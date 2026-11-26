/*
 * "Download my data" (round 2, feature 5): what the forum keeps of a member, read with their own
 * session and put in one JSON file built in the browser (`montada-<user>-<yyyy-mm-dd>.json`).
 *
 * Everything is found by owner, the way the profile page finds a member's posts: per reading scope
 * (exportScopes; never `/c`, which members can't query), one scope after another, EXPORT_PAGE
 * records a query, so a member with years of posts costs a modest stream of reads. In it:
 * - the account (`/user/profile`) and the forum profile;
 * - every thread and reply they wrote that is not deleted: category path, title, Markdown body,
 *   dates and link (a reply's thread title comes from one batched lookup);
 * - their posts waiting for review (/pending/<member>) and their scheduled threads
 *   (/scheduled/<member>: feature 13), with when each publishes;
 * - their thread series (/series/<member>, round 3): each one's title and its threads' links;
 * - their saved posts, follows (threads, and thread mutes; categories and tags; saved searches),
 *   ignored members and muted categories;
 * - the devices they get phone notifications on (/prefs/<member>/push) and their notification
 *   settings (/prefs/<member>/notify: the alert groups switched off, quiet hours);
 * - their poll votes, RSVPs and reactions: attachments they own, one query per scope;
 * - the drafts this browser keeps for them (drafts are never sent to dmart).
 * A part that can't be read is listed in `incomplete` and the file is still made; a kind past
 * EXPORT_MAX records in one scope is cut there and listed too.
 */
import { getProfile as fetchAccount, query, type Q, type ResponseRecord } from '$lib/dmart/client';
import { pickText } from '$lib/format';
import { parseDmartDate, toReply, toThread } from '$lib/model/mappers';
import type { Access } from '$lib/model/access';
import {
	SUB,
	categoryPath,
	isShortname,
	parsePostSubpath,
	repliesSubpath,
	scheduledPath,
	seriesPath,
	threadUrl,
	voteShortname
} from '$lib/model/paths';
import { tagPath } from '$lib/model/tags';
import { searchAlertPath } from '$lib/model/searchAlerts';
import type { Category, Locale, PostRef, Thread } from '$lib/model/types';
import { memberDrafts } from '$lib/state/drafts';
import { RSVP_PREFIX, toRsvp } from './events';
import { listTopicFollows } from './followTopics';
import { listSearchAlerts } from './searchAlerts';
import { listFollowRecords } from './follows';
import { fetchMutes } from './mutes';
import { fetchNotifyPrefs } from './notifyPrefs';
import { fetchDevices } from './push';
import { avatarUrl, forgetProfile, getProfile, profileSince } from './profiles';
import { parsePendingSubpath } from './queue';
import { toScheduled } from '$lib/model/schedule';
import { SERIES_SCHEMA, toSeries } from '$lib/model/series';
import { listSaved } from './saved';
import { NOT_DELETED, THREAD_ONLY, threadsByRef } from './threads';

/** What the file says it is (`format`), and the version of its shape. */
export const EXPORT_FORMAT = 'montada-member-data';
export const EXPORT_VERSION = 1;
/** Records read per query. */
export const EXPORT_PAGE = 100;
/** At most this many records of one kind in one scope; past it the kind is cut short. */
export const EXPORT_MAX = 10_000;

/** What is being read, for the progress line (with how many records so far). */
export type ExportStep =
	| 'account'
	| 'threads'
	| 'replies'
	| 'waiting'
	| 'scheduled'
	| 'series'
	| 'saved'
	| 'follows'
	| 'mutes'
	| 'devices'
	| 'notify'
	| 'votes'
	| 'titles';

/** A part of the file; `incomplete` names the ones that could not be read whole. */
export type ExportPart =
	| 'account'
	| 'profile'
	| 'threads'
	| 'replies'
	| 'waiting'
	| 'scheduled'
	| 'series'
	| 'saved'
	| 'follows'
	| 'mutes'
	| 'devices'
	| 'notify'
	| 'votes';

export interface ExportProgress {
	step: ExportStep;
	count: number;
}

export interface ExportInput {
	user: string;
	/** The member's reading scopes (exportScopes). */
	scopes: readonly string[];
	/** The forum's categories, for category paths (by key; a missing one is its key). */
	categories: readonly Category[];
	locale: Locale;
	forum: { name: string; address: string };
	/** An app path (`/t/…`) as a full address. */
	link: (path: string) => string;
	onProgress?: (p: ExportProgress) => void;
	now?: Date;
}

/**
 * Every scope the member reads: Access.scopes and the categories its cap (ROLE_SCOPES_MAX, for
 * the lists) left out, as category scopes. The export reads them one after another, so all of
 * them are read.
 */
export function exportScopes(
	a: Pick<Access, 'scopes' | 'overflow'>,
	categories: readonly Category[]
): string[] {
	const byKey = new Map(categories.map((c) => [c.key, c]));
	const extra = a.overflow.flatMap((k) => {
		const c = byKey.get(k);
		return c ? [categoryPath(c.tier, c.key)] : [];
	});
	return [...new Set([...a.scopes, ...extra])];
}

/** `montada-<user>-<yyyy-mm-dd>.json`, the date in the member's own time zone. */
export function exportFileName(user: string, at: Date): string {
	const p = (n: number) => String(n).padStart(2, '0');
	const day = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
	return `montada-${user}-${day}.json`;
}

/** A category's names from the top of the tree down to it (a key the forum lacks: the key). */
export function categoryNames(
	key: string,
	categories: readonly Category[],
	locale: Locale
): string[] {
	const byKey = new Map(categories.map((c) => [c.key, c]));
	const out: string[] = [];
	const seen = new Set<string>();
	for (let k: string | null = key; k && !seen.has(k);) {
		seen.add(k);
		const c = byKey.get(k);
		out.unshift(c ? pickText(c.name, locale) || k : k);
		k = c?.parent ?? null;
	}
	return out;
}

const iso = (d: Date): string | null => (Number.isNaN(d.getTime()) ? null : d.toISOString());
const isoOf = (s: unknown): string | null => (typeof s === 'string' && s ? iso(new Date(s)) : null);
const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);

/**
 * A post's place from its path, `c/<tier>/<category>/<thread>[/<reply>]` (the leading slash is
 * optional): its category, its thread (as a ref) and the reply, if it is one.
 */
function placeOf(path: string): { category: string; thread: PostRef; reply: string | null } | null {
	const parts = path.split('/').filter(Boolean);
	if (parts[0] !== 'c' || parts.length < 4 || parts.length > 5) return null;
	return {
		category: parts[2],
		thread: { subpath: `/${parts.slice(0, 3).join('/')}`, shortname: parts[3] },
		reply: parts[4] ?? null
	};
}

/**
 * Every record `q` finds, EXPORT_PAGE at a time (oldest first), at most EXPORT_MAX; `cut` when
 * there were more. `seen` is told the running count.
 */
async function readAll(
	q: Q,
	seen?: (n: number) => void
): Promise<{ records: ResponseRecord[]; cut: boolean }> {
	const records: ResponseRecord[] = [];
	for (;;) {
		const page = await query({
			sort_by: 'created_at',
			sort_type: 'ascending',
			...q,
			limit: EXPORT_PAGE,
			offset: records.length
		});
		records.push(...page.records);
		seen?.(records.length);
		if (page.records.length < EXPORT_PAGE) return { records, cut: false };
		if (records.length >= EXPORT_MAX) return { records, cut: true };
	}
}

export interface ExportFile {
	format: string;
	version: number;
	exported_at: string;
	forum: { name: string; address: string };
	account: Record<string, unknown> | null;
	profile: Record<string, unknown> | null;
	threads: Record<string, unknown>[];
	replies: Record<string, unknown>[];
	waiting_posts: Record<string, unknown>[];
	scheduled_posts: Record<string, unknown>[];
	/** Their thread series: each one's title and its threads, in order. */
	series: Record<string, unknown>[];
	saved_posts: Record<string, unknown>[];
	follows: Record<string, unknown>[];
	mutes: { ignored_members: string[]; muted_categories: Record<string, unknown>[] } | null;
	/** The devices phone notifications are on for (their name, since when, the push address). */
	phone_notification_devices: Record<string, unknown>[];
	/** The alert groups switched off and the quiet hours; null when none were saved. */
	notification_settings: {
		groups_switched_off: string[];
		quiet_hours: { on: boolean; from: string; to: string; time_zone: string };
	} | null;
	poll_votes: Record<string, unknown>[];
	rsvps: Record<string, unknown>[];
	reactions: Record<string, unknown>[];
	drafts_in_this_browser: Record<string, unknown>[];
	/** The parts that could not be read whole: failed, or cut at EXPORT_MAX. */
	incomplete: { part: ExportPart; reason: 'failed' | 'too_many'; message?: string }[];
}

/** Reads everything the forum keeps of `i.user` (see the top of this file). Never rejects for one part. */
export async function gatherYourData(i: ExportInput): Promise<ExportFile> {
	const { user, scopes, locale } = i;
	if (!isShortname(user)) throw new Error(`not a username: ${user}`);
	const tell = (step: ExportStep, count = 0) => i.onProgress?.({ step, count });
	const category = (key: string) => ({ key, path: categoryNames(key, i.categories, locale) });
	const threadLink = (cat: string, thread: string) =>
		i.link(threadUrl({ category: cat, shortname: thread }));
	const out: ExportFile = {
		format: EXPORT_FORMAT,
		version: EXPORT_VERSION,
		exported_at: (i.now ?? new Date()).toISOString(),
		forum: i.forum,
		account: null,
		profile: null,
		threads: [],
		replies: [],
		waiting_posts: [],
		scheduled_posts: [],
		series: [],
		saved_posts: [],
		follows: [],
		mutes: null,
		phone_notification_devices: [],
		notification_settings: null,
		poll_votes: [],
		rsvps: [],
		reactions: [],
		drafts_in_this_browser: [],
		incomplete: []
	};
	const failed = (part: ExportPart, e: unknown) => {
		console.warn(`montada: your data: ${part}`, e);
		out.incomplete.push({
			part,
			reason: 'failed',
			...(e instanceof Error && e.message ? { message: e.message } : {})
		});
	};
	const cut = (part: ExportPart) => {
		if (!out.incomplete.some((x) => x.part === part && x.reason === 'too_many'))
			out.incomplete.push({ part, reason: 'too_many' });
	};
	/** Reads `q` in every scope, one after another; null when a scope failed. */
	const inScopes = async (
		part: ExportPart,
		step: ExportStep,
		q: Omit<Q, 'subpath'>
	): Promise<ResponseRecord[] | null> => {
		const all: ResponseRecord[] = [];
		tell(step, 0);
		try {
			for (const subpath of scopes) {
				const before = all.length;
				const r = await readAll({ ...q, subpath }, (n) => tell(step, before + n));
				all.push(...r.records);
				if (r.cut) cut(part);
			}
			return all;
		} catch (e) {
			failed(part, e);
			return null;
		}
	};

	// ── the account and the profile
	tell('account');
	try {
		const a = await fetchAccount();
		if (a)
			out.account = {
				username: a.shortname,
				display_name: a.displayname,
				email: a.email,
				roles: a.roles
			};
	} catch (e) {
		failed('account', e);
	}
	try {
		forgetProfile(user); // the profile as it is now, not as an open page last read it
		const p = await getProfile(user);
		if (p) {
			const since = await profileSince(user);
			if (out.account) out.account.joined = since ? iso(since) : null;
			out.profile = {
				display_name: p.displayname,
				bio: p.bio,
				signature: p.signature,
				language: p.locale,
				shown_online: p.show_online,
				picture: avatarUrl(p),
				link: i.link(`/u/${encodeURIComponent(user)}`)
			};
		}
	} catch (e) {
		failed('profile', e);
	}

	// ── threads and replies
	const who = `@owner_shortname:${user}`;
	const threadRecs = await inScopes('threads', 'threads', {
		filter_types: ['content'],
		retrieve_json_payload: true,
		search: `${who} ${THREAD_ONLY} ${NOT_DELETED}`
	});
	const threads = dedupe((threadRecs ?? []).map(toThread), (t) => repliesSubpath(t.ref));
	const replyRecs = await inScopes('replies', 'replies', {
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		retrieve_json_payload: true,
		search: `${who} ${NOT_DELETED}`
	});
	const replies = dedupe((replyRecs ?? []).map(toReply), (r) => repliesSubpath(r.ref));

	// ── votes, RSVPs and reactions: attachments the member owns
	const attachmentRecs = await inScopes('votes', 'votes', {
		type: 'attachments',
		filter_types: ['json', 'reaction'],
		retrieve_json_payload: true,
		search: who
	});

	// ── the titles of every thread the replies, votes, RSVPs and reactions belong to
	const known = new Map<string, Thread>(threads.map((t) => [repliesSubpath(t.ref), t]));
	const wanted = new Map<string, PostRef>();
	const want = (path: string) => {
		const at = placeOf(path);
		const key = at && repliesSubpath(at.thread);
		if (at && key && !known.has(key)) wanted.set(key, at.thread);
	};
	for (const r of replies) want(repliesSubpath(r.thread));
	for (const a of attachmentRecs ?? []) want(a.subpath);
	if (wanted.size) {
		tell('titles', wanted.size);
		try {
			for (const t of await threadsByRef([...wanted.values()], scopes))
				known.set(repliesSubpath(t.ref), t);
		} catch (e) {
			// the titles are a courtesy: the posts are listed without them
			console.warn('montada: your data: thread titles', e);
		}
	}
	/** The thread a post path belongs to: its title (null when unknown or deleted) and link. */
	const threadOf = (path: string) => {
		const at = placeOf(path);
		if (!at) return null;
		const t = known.get(repliesSubpath(at.thread));
		return {
			title: t && !t.body.deleted ? t.body.title : null,
			link: threadLink(at.category, at.thread.shortname),
			thread: t ?? null,
			category: at.category,
			reply: at.reply
		};
	};

	out.threads = threads.map((t) => ({
		title: t.body.title,
		body: t.body.body,
		category: category(parsePostSubpath(t.ref.subpath)?.category ?? t.category),
		post_type: t.postType,
		tags: t.body.tags,
		...(t.body.poll ? { poll: t.body.poll } : {}),
		...(t.body.event ? { event: t.body.event } : {}),
		created_at: iso(t.createdAt),
		updated_at: iso(t.updatedAt),
		edited_at: isoOf(t.body.edited_at),
		link: threadLink(parsePostSubpath(t.ref.subpath)?.category ?? t.category, t.shortname)
	}));
	out.replies = replies.map((r) => {
		const at = threadOf(repliesSubpath(r.thread));
		const cat = parsePostSubpath(r.thread.subpath)?.category ?? at?.category ?? '';
		const link = threadLink(cat, r.thread.shortname);
		return {
			body: r.body.body,
			thread: { title: at?.title ?? null, link },
			category: category(cat),
			...(r.body.quote_of ? { quotes_reply: r.body.quote_of } : {}),
			...(r.body.parent ? { side_reply_to: r.body.parent } : {}),
			created_at: iso(r.createdAt),
			updated_at: iso(r.updatedAt),
			edited_at: isoOf(r.body.edited_at),
			link: `${link}#${encodeURIComponent(r.shortname)}`
		};
	});

	for (const rec of attachmentRecs ?? []) {
		const at = threadOf(rec.subpath);
		if (!at) continue;
		const a = (rec.attributes ?? {}) as {
			created_at?: unknown;
			updated_at?: unknown;
			payload?: { body?: Record<string, unknown> };
		};
		const when = (v: unknown) => (typeof v === 'string' && v ? iso(parseDmartDate(v)) : null);
		const body = a.payload?.body ?? {};
		const thread = { title: at.title, link: at.link };
		if (rec.resource_type === 'reaction') {
			if (typeof body.kind !== 'string') continue;
			out.reactions.push({
				kind: body.kind,
				on: at.reply ? 'reply' : 'thread',
				thread,
				link: at.reply ? `${at.link}#${encodeURIComponent(at.reply)}` : at.link,
				at: when(a.created_at)
			});
		} else if (!at.reply && rec.shortname === voteShortname(user)) {
			const keys = Array.isArray(body.options)
				? body.options.filter((o): o is string => typeof o === 'string')
				: [];
			const poll = at.thread?.body.poll ?? null;
			out.poll_votes.push({
				thread,
				question: poll?.question ?? null,
				options: keys.map((k) => poll?.options.find((o) => o.key === k)?.label ?? k),
				at: when(a.updated_at ?? a.created_at)
			});
		} else if (!at.reply && rec.shortname.startsWith(RSVP_PREFIX)) {
			const r = toRsvp(rec);
			if (r)
				out.rsvps.push({
					thread,
					answer: r.answer,
					at: r.at ? new Date(r.at).toISOString() : null
				});
		}
	}

	// ── posts waiting for review
	tell('waiting');
	try {
		const { records, cut: over } = await readAll(
			{ subpath: `${SUB.pending}/${user}`, filter_types: ['content'], retrieve_json_payload: true },
			(n) => tell('waiting', n)
		);
		if (over) cut('waiting');
		for (const rec of records) {
			const at = parsePendingSubpath(slash(rec.subpath));
			const a = (rec.attributes ?? {}) as { created_at?: unknown; payload?: { body?: unknown } };
			const b = (a.payload?.body ?? {}) as Record<string, unknown>;
			if (!at || at.author !== user || typeof b.body !== 'string') continue;
			out.waiting_posts.push({
				kind: at.thread ? 'reply' : 'thread',
				category: category(at.category),
				...(at.thread ? { thread: threadLink(at.category, at.thread) } : {}),
				...(typeof b.title === 'string' ? { title: b.title } : {}),
				body: b.body,
				created_at: typeof a.created_at === 'string' ? iso(parseDmartDate(a.created_at)) : null
			});
		}
	} catch (e) {
		failed('waiting', e);
	}

	// ── scheduled threads (feature 13): a forum without them answers an empty folder
	tell('scheduled');
	try {
		const { records, cut: over } = await readAll(
			{
				subpath: scheduledPath(user),
				filter_types: ['content'],
				retrieve_json_payload: true
			},
			(n) => tell('scheduled', n)
		);
		if (over) cut('scheduled');
		for (const rec of records) {
			const s = toScheduled({ ...rec, subpath: slash(rec.subpath) });
			if (!s || s.author !== user) continue;
			out.scheduled_posts.push({
				category: category(s.category),
				title: s.title,
				body: s.body,
				tags: s.tags,
				publish_at: iso(s.publishAt),
				...(s.failed ? { not_published_because: s.failed } : {}),
				created_at: iso(s.createdAt)
			});
		}
	} catch (e) {
		failed('scheduled', e);
	}

	// ── thread series (round 3): a forum without them answers an empty folder
	tell('series');
	try {
		const { records, cut: over } = await readAll(
			{
				subpath: seriesPath(user),
				exact_subpath: true,
				filter_types: ['content'],
				filter_schema_names: [SERIES_SCHEMA],
				retrieve_json_payload: true
			},
			(n) => tell('series', n)
		);
		if (over) cut('series');
		for (const rec of records) {
			const s = toSeries({ ...rec, subpath: slash(rec.subpath) });
			if (!s || s.author !== user) continue;
			out.series.push({
				title: s.title,
				threads: s.parts.map((p) => ({
					category: category(p.category),
					link: threadLink(p.category, p.shortname)
				})),
				updated_at: iso(s.updatedAt)
			});
		}
	} catch (e) {
		failed('series', e);
	}

	// ── saved posts
	tell('saved');
	try {
		for (let offset = 0; ;) {
			const { records } = await listSaved(user, offset, EXPORT_PAGE);
			for (const s of records) {
				const at = placeOf(`${s.postSubpath}/${s.postShortname}`);
				if (!at) continue;
				const link = threadLink(at.category, at.thread.shortname);
				out.saved_posts.push({
					kind: s.kind,
					link: at.reply ? `${link}#${encodeURIComponent(at.reply)}` : link,
					saved_at: iso(s.savedAt)
				});
			}
			offset += records.length;
			tell('saved', offset);
			if (records.length < EXPORT_PAGE) break;
			if (offset >= EXPORT_MAX) {
				cut('saved');
				break;
			}
		}
	} catch (e) {
		failed('saved', e);
	}

	// ── follows, ignored members and muted categories
	tell('follows');
	try {
		const [threads, topics, searches] = await Promise.all([
			listFollowRecords(user),
			listTopicFollows(user),
			listSearchAlerts(user)
		]);
		for (const f of threads) {
			const at = placeOf(f.threadSubpath);
			if (!at) continue;
			out.follows.push({
				kind: 'thread',
				state: f.state,
				thread: threadLink(at.category, at.thread.shortname),
				since: iso(f.since)
			});
		}
		// round 2: the categories and tags they follow
		for (const f of topics) {
			const page = f.kind === 'category' ? `/c/${encodeURIComponent(f.target)}` : tagPath(f.target);
			out.follows.push({
				kind: f.kind,
				state: 'following',
				...(f.kind === 'category' ? { category: category(f.target) } : { tag: f.target }),
				...(page ? { link: i.link(page) } : {}),
				since: iso(f.since)
			});
		}
		// round 3: their saved searches (search alerts)
		for (const a of searches) {
			out.follows.push({
				kind: 'search',
				state: 'following',
				query: a.query,
				...(a.category ? { category: category(a.category) } : {}),
				...(a.tag ? { tag: a.tag } : {}),
				link: i.link(searchAlertPath(a)),
				since: iso(a.since)
			});
		}
	} catch (e) {
		failed('follows', e);
	}
	tell('mutes');
	try {
		const { list } = await fetchMutes(user);
		out.mutes = {
			ignored_members: [...list.members],
			muted_categories: list.categories.map(category)
		};
	} catch (e) {
		failed('mutes', e);
	}
	tell('devices');
	try {
		const { list } = await fetchDevices(user);
		out.phone_notification_devices = list.map((d) => ({
			name: d.label,
			turned_on: d.created,
			push_address: d.endpoint
		}));
	} catch (e) {
		failed('devices', e);
	}
	tell('notify');
	try {
		const { prefs, exists } = await fetchNotifyPrefs(user);
		if (exists)
			out.notification_settings = {
				groups_switched_off: [...prefs.off],
				quiet_hours: {
					on: prefs.quiet.on,
					from: prefs.quiet.from,
					to: prefs.quiet.to,
					time_zone: prefs.quiet.tz
				}
			};
	} catch (e) {
		failed('notify', e);
	}

	// ── this browser's drafts
	out.drafts_in_this_browser = memberDrafts(user).map((d) => ({
		box: d.box,
		saved_at: new Date(d.at).toISOString(),
		draft: d.data
	}));
	return out;
}

/** `xs` without the ones whose `key` came before (a scope seen twice lists a post twice). */
function dedupe<T>(xs: T[], key: (x: T) => string): T[] {
	const seen = new Set<string>();
	return xs.filter((x) => {
		const k = key(x);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

/** The file as text (two-space indented JSON). */
export function exportText(f: ExportFile): string {
	return JSON.stringify(f, null, 2) + '\n';
}
