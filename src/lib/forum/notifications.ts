import { create, patch, patchMany, query } from '$lib/dmart/client';
import { getConfig } from '$lib/config';
import { excerpt, extractMentions } from '$lib/markdown';
import { toNotification } from '$lib/model/mappers';
import { inboxPath, isShortname, parsePostSubpath, threadUrl } from '$lib/model/paths';
import type { ForumNotification, NotificationKind, PostRef, Reply, Thread } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';
import { sideReplyRecipients } from './conversations';
import { getProfile } from './profiles';
import { conversationRows, getReply } from './replies';

/**
 * Persistent notifications (spec §13): a `notification` content entry in the recipient's inbox
 * `/notifications/<user>`, created by the acting client. Members may create in anyone's inbox but
 * read, update and delete only their own. Readers take the actor from the record's
 * `owner_shortname` (set by dmart), never from `body.actor`.
 */

export type ModerationAction =
	| 'pinned'
	| 'locked'
	| 'deleted'
	| 'moved'
	| 'warned'
	| 'suspended'
	| 'unsuspended'
	| 'approved'
	| 'rejected'
	| 'published_reply'
	| 'published_mention'
	| 'published_quote';

/** A notification as listed from my inbox; `action` is set on moderation notifications. */
export interface InboxItem extends ForumNotification {
	action: ModerationAction | null;
}

const ACTIONS: readonly string[] = [
	'pinned',
	'locked',
	'deleted',
	'moved',
	'warned',
	'suspended',
	'unsuspended',
	'approved',
	'rejected',
	'published_reply',
	'published_mention',
	'published_quote'
];
const UNREAD = '@payload.body.read:false';
const PAGE = 20;
/**
 * With mutes, the unread count reads this many of the newest unread alerts to leave out the ones
 * the bell hides; hidden ones past them still count.
 */
export const UNREAD_SCAN = 100;
const MARK_PAGE = 100;
const SENT_MAX = 500;

const me = (): string | null => session.user?.shortname || null;
const enabled = (): boolean => forum.settings?.features.notifications !== false;
const key = (t: PostRef) => `${t.subpath}/${t.shortname}`;

/** Who to notify: deduplicated, without the actor, without empty names. */
export function notificationRecipients(
	kind: NotificationKind,
	actor: string,
	candidates: string[]
): string[] {
	return [...new Set(candidates.map((c) => c.trim()))].filter((c) => c !== '' && c !== actor);
}

/*
 * Deduplication per target for this session: one notification per user per post for replies and
 * mentions (a reply that also @mentions the thread owner notifies them once, and editing a post
 * never re-notifies), and one per user per target and action for accepted answers and moderation.
 * Recipients are claimed synchronously, so concurrent calls cannot both notify the same user.
 */
const sent = new Map<string, Set<string>>();

function claim(scope: string, users: string[]): string[] {
	let seen = sent.get(scope);
	if (!seen) {
		seen = new Set();
		sent.set(scope, seen);
		if (sent.size > SENT_MAX) sent.delete(sent.keys().next().value as string);
	}
	const fresh = users.filter((u) => !seen.has(u));
	for (const u of fresh) seen.add(u);
	return fresh;
}

/**
 * Whether a target's text may travel to an inbox. Content in the staff tier never does (R19):
 * moving content between tiers keeps its owner, so a member can own a thread they can no longer
 * read. The one exception is a moderation notice, which quotes the recipient's own post.
 */
function excerptAllowed(kind: NotificationKind, target: PostRef): boolean {
	return (
		isModerationKind(kind) ||
		!['staff', 'priv'].includes(parsePostSubpath(target.subpath)?.tier ?? '')
	);
}

/**
 * Whether alerts of `kind` are moderation notices about the recipient's own post: a moderation
 * action, or its thread marked a duplicate (round 3). They quote that post even in the staff
 * tiers, and the member's mutes never hide them.
 */
export function isModerationKind(kind: NotificationKind): boolean {
	return kind === 'moderation' || kind === 'duplicate';
}

/** Creates the notifications; best effort: failures are logged and never reject. */
async function deliver(
	users: string[],
	body: { kind: NotificationKind; actor: string; target: PostRef; excerpt: string } & Record<
		string,
		unknown
	>
): Promise<void> {
	const text = excerptAllowed(body.kind, body.target) ? body.excerpt : '';
	const results = await Promise.allSettled(
		users.map((u) =>
			create('content', inboxPath(u), 'auto', {
				is_active: true,
				payload: {
					content_type: 'json',
					schema_shortname: 'notification',
					body: { ...body, target: { ...body.target }, excerpt: text, read: false }
				}
			})
		)
	);
	results.forEach((r, i) => {
		if (r.status === 'rejected')
			console.warn(`montada: could not notify ${users[i]} (${body.kind})`, r.reason);
	});
}

const postScope = (target: PostRef) => `post|${key(target)}`;
const isThread = (p: Thread | Reply): p is Thread => 'tier' in p;
const textOf = (p: Thread | Reply) => (isThread(p) ? p.body.title : excerpt(p.body.body));

/**
 * Notifies the thread owner of a new reply (skipped for yourself). While the follow plugin runs
 * (`features.follow_alerts`) it alerts every follower, the owner included, so the client sends
 * nothing; with it off, this is v1's owner notice.
 */
export async function notifyForReply(thread: Thread, reply: Reply): Promise<void> {
	const actor = me();
	if (!actor || !enabled() || forum.settings?.features.follow_alerts === true) return;
	const to = claim(postScope(reply.ref), notificationRecipients('reply', actor, [thread.owner]));
	if (!to.length) return;
	await deliver(to, { kind: 'reply', actor, target: reply.ref, excerpt: excerpt(reply.body.body) });
}

/**
 * Notifies the people in a side conversation: the parent's author and the authors of its side
 * replies (deleted posts and yourself left out). The thread owner is left out while the client
 * sends them `reply`. One notice per person and reply, shared with `reply` and mention notices.
 */
export async function notifySideReply(thread: Thread, reply: Reply): Promise<void> {
	const actor = me();
	const parent = reply.body.parent;
	if (!parent || !actor || !enabled() || !isShortname(parent)) return;
	const [host, rows] = await Promise.all([
		getReply(thread, parent),
		conversationRows(thread.ref, parent)
	]);
	const conversation = rows.filter((x) => x.shortname !== reply.shortname);
	const to = claim(
		postScope(reply.ref),
		sideReplyRecipients({
			actor,
			threadOwner: thread.owner,
			ownerAlerted: forum.settings?.features.follow_alerts !== true,
			parent: host ? { owner: host.owner, deleted: host.body.deleted } : null,
			conversation
		})
	);
	if (!to.length) return;
	await deliver(to, {
		kind: 'side_reply',
		actor,
		target: reply.ref,
		excerpt: excerpt(reply.body.body)
	});
}

const QUOTE_LINE = /^ {0,3}>/;

/**
 * `md` without the quotes it opens with (every leading `>` line, and the blank lines before,
 * between and after them: a reply may quote several posts), so a quote notice shows what was said
 * rather than the recipient's own words. Unchanged when nothing would remain, or when it does not
 * open with a quote.
 */
export function withoutLeadingQuote(md: string): string {
	const lines = md.split('\n');
	let i = 0;
	let quoted = false;
	for (; i < lines.length; i++) {
		if (QUOTE_LINE.test(lines[i])) quoted = true;
		else if (lines[i].trim() !== '') break;
	}
	if (!quoted) return md;
	const rest = lines.slice(i).join('\n');
	return rest.trim() ? rest : md;
}

/**
 * Notifies the author of the reply a new reply quotes (`quote_of`): not for a quote of the
 * opening post (the thread's owner gets `reply`), of a deleted or missing reply, or of your own.
 * One notice per person and reply, shared with `reply`, mention and `side_reply` notices.
 */
export async function notifyQuote(thread: Thread, reply: Reply): Promise<void> {
	const actor = me();
	const quoted = reply.body.quote_of;
	if (!quoted || quoted === thread.shortname || !isShortname(quoted)) return;
	if (!actor || !enabled()) return;
	const host = await getReply(thread, quoted);
	if (!host || host.body.deleted) return;
	const to = claim(postScope(reply.ref), notificationRecipients('quote', actor, [host.owner]));
	if (!to.length) return;
	await deliver(to, {
		kind: 'quote',
		actor,
		target: reply.ref,
		excerpt: excerpt(withoutLeadingQuote(reply.body.body))
	});
}

/**
 * Notifies every @mentioned user in `md` (deduplicated, skipped for yourself, and only users who
 * have a forum profile). Like every kind, a post in the staff tier sends no excerpt.
 */
export async function notifyMentions(post: Thread | Reply, md: string): Promise<void> {
	const actor = me();
	if (!actor || !enabled()) return;
	const named = notificationRecipients('mention', actor, extractMentions(md));
	if (!named.length) return;
	const known = await Promise.all(
		named.map((u) =>
			getProfile(u).then(
				(p) => (p ? u : null),
				() => null
			)
		)
	);
	const to = claim(
		postScope(post.ref),
		known.filter((u): u is string => u !== null)
	);
	if (!to.length) return;
	await deliver(to, { kind: 'mention', actor, target: post.ref, excerpt: excerpt(md) });
}

/** Notifies the reply's author that their answer was accepted. */
export async function notifyAccepted(thread: Thread, reply: Reply): Promise<void> {
	const actor = me();
	if (!actor || !enabled()) return;
	const to = claim(
		`accepted|${key(reply.ref)}`,
		notificationRecipients('accepted', actor, [reply.owner])
	);
	if (!to.length) return;
	await deliver(to, { kind: 'accepted', actor, target: reply.ref, excerpt: thread.body.title });
}

/** Notifies the post's author of a moderator action. */
export async function notifyModeration(
	target: Thread | Reply,
	action: 'pinned' | 'locked' | 'deleted' | 'moved',
	actor: string
): Promise<void> {
	const by = actor || me();
	if (!by || !enabled()) return;
	const to = claim(
		`moderation|${action}|${key(target.ref)}`,
		notificationRecipients('moderation', by, [target.owner])
	);
	if (!to.length) return;
	await deliver(to, {
		kind: 'moderation',
		actor: by,
		action,
		target: target.ref,
		excerpt: textOf(target)
	});
}

/**
 * Tells the thread's author that staff marked it a duplicate (round 3, model/duplicates.ts): a
 * `duplicate` alert about their thread, quoting its title (the thread's banner links the
 * original). Once per thread and original this session; not for your own thread. Best effort:
 * never rejects (the mark is made).
 */
export async function notifyDuplicate(t: Thread, original: PostRef): Promise<void> {
	const actor = me();
	if (!actor || !enabled()) return;
	const to = claim(
		`duplicate|${key(t.ref)}|${key(original)}`,
		notificationRecipients('duplicate', actor, [t.owner])
	);
	if (!to.length) return;
	await deliver(to, { kind: 'duplicate', actor, target: t.ref, excerpt: t.body.title });
}

/**
 * Tells a member of a moderation action on them (feature 7: a warning, a suspension, its end),
 * about `target` (the post it is about, else their profile), with `excerpt` (the reason). Not
 * deduplicated: each action is its own notice. Never rejects: the action it tells of is done, so
 * a failed write is only logged; does nothing while the forum's notifications are off.
 */
export async function notifyMember(
	user: string,
	action: 'warned' | 'suspended' | 'unsuspended' | 'approved' | 'rejected',
	n: { target: PostRef; excerpt: string; until?: number }
): Promise<void> {
	const by = me();
	if (!by || !enabled() || user === by) return;
	try {
		await create('content', inboxPath(user), 'auto', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'notification',
				body: {
					kind: 'moderation',
					actor: by,
					action,
					target: { ...n.target },
					excerpt: n.excerpt,
					...(n.until ? { until: n.until } : {}),
					read: false
				}
			}
		});
	} catch (e) {
		console.warn(`montada: could not tell ${user} (${action})`, e);
	}
}

/** A post's text as one line for a notice; plain when there is no DOM (never in the browser). */
function plainExcerpt(md: string): string {
	try {
		return excerpt(md);
	} catch {
		const t = md.replace(/\s+/g, ' ').trim();
		return t.length > 140 ? `${t.slice(0, 139)}…` : t;
	}
}

/**
 * What a post sends as it appears, for one staff approved from the queue (feature 8): its thread's
 * owner (a reply), the author of the reply it quotes, and the people it @mentions who have a
 * profile. dmart makes the approver each notice's owner, so the notices say what happened: the
 * approver published a reply in your thread, a reply that quotes you, a post that mentions you
 * (never "the approver replied"). The author and the approver are left out; one notice per
 * person, the first reason winning. While the follow plugin runs (`features.follow_alerts`) the
 * thread's owner is told by it (a reply moved in from the queue counts as new), so not here.
 * Best effort: never rejects.
 */
export async function notifyPublished(p: {
	ref: PostRef;
	author: string;
	body: string;
	threadOwner: string | null;
	quoteOf: string | null;
}): Promise<void> {
	const by = me();
	if (!by || !enabled()) return;
	try {
		const why = new Map<string, ModerationAction>();
		const add = (u: string | null | undefined, a: ModerationAction) => {
			if (u && u !== p.author && u !== by && !why.has(u)) why.set(u, a);
		};
		if (forum.settings?.features.follow_alerts !== true) add(p.threadOwner, 'published_reply');
		if (p.quoteOf && parsePostSubpath(p.ref.subpath)?.thread && isShortname(p.quoteOf)) {
			const { records } = await query({
				type: 'search',
				subpath: p.ref.subpath,
				exact_subpath: true,
				filter_types: ['content'],
				filter_shortnames: [p.quoteOf],
				limit: 1
			});
			const rec = records.find((r) => r.shortname === p.quoteOf);
			const owner = (rec?.attributes as { owner_shortname?: unknown } | undefined)?.owner_shortname;
			add(typeof owner === 'string' ? owner : null, 'published_quote');
		}
		for (const u of extractMentions(p.body)) {
			if (why.has(u) || u === p.author || u === by) continue;
			if (await getProfile(u).catch(() => null)) add(u, 'published_mention');
		}
		const text = plainExcerpt(p.body);
		const results = await Promise.allSettled(
			[...why].map(([u, action]) =>
				create('content', inboxPath(u), 'auto', {
					is_active: true,
					payload: {
						content_type: 'json',
						schema_shortname: 'notification',
						body: {
							kind: 'moderation',
							actor: by,
							action,
							target: { ...p.ref },
							excerpt: text,
							read: false
						}
					}
				})
			)
		);
		for (const r of results)
			if (r.status === 'rejected')
				console.warn('montada: a published post’s alert failed', r.reason);
	} catch (e) {
		console.warn('montada: could not send the published post’s alerts', e);
	}
}

function toInboxItem(rec: Parameters<typeof toNotification>[0]): InboxItem {
	const body = (rec.attributes as { payload?: { body?: { action?: unknown } } } | undefined)
		?.payload?.body;
	const action =
		typeof body?.action === 'string' && ACTIONS.includes(body.action) ? body.action : null;
	const followAlerts = forum.settings?.features.follow_alerts === true;
	return {
		...toNotification(rec, getConfig().space, { followAlerts }),
		action: action as ModerationAction | null
	};
}

/**
 * A page of my inbox, newest first. `search`: clauses that leave alerts out (the notification
 * settings' switched-off groups, model/notifyPrefs.ts inboxClauses).
 */
export async function listMyNotifications(opts?: {
	offset?: number;
	limit?: number;
	search?: string;
}): Promise<InboxItem[]> {
	const user = me();
	if (!user) return [];
	const { records } = await query({
		type: 'search',
		subpath: inboxPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['notification'],
		...(opts?.search ? { search: opts.search } : {}),
		sort_by: 'created_at',
		sort_type: 'descending',
		offset: opts?.offset ?? 0,
		limit: opts?.limit ?? PAGE,
		retrieve_json_payload: true
	});
	return records.map(toInboxItem);
}

/**
 * Number of unread notifications in my inbox (one query). `search` leaves alerts out in dmart
 * (the switched-off groups, inboxClauses); `hides` (the member's mutes, and what the clauses
 * can't say) leaves out the ones the bell does not show among the newest UNREAD_SCAN unread.
 */
export async function countUnread(hides?: (n: InboxItem) => boolean, search = ''): Promise<number> {
	const user = me();
	if (!user) return 0;
	const { records, total } = await query({
		type: 'search',
		subpath: inboxPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['notification'],
		search: search ? `${UNREAD} ${search}` : UNREAD,
		limit: hides ? UNREAD_SCAN : 1,
		retrieve_total: true,
		...(hides
			? { sort_by: 'created_at', sort_type: 'descending' as const, retrieve_json_payload: true }
			: {})
	});
	const all = total >= 0 ? total : records.length;
	if (!hides) return all;
	return Math.max(0, all - records.map(toInboxItem).filter(hides).length);
}

/** What marking a notification read patches: `read` only. */
const READ = () => ({ payload: { content_type: 'json', body: { read: true } } });

export async function markRead(n: ForumNotification): Promise<void> {
	const user = me();
	if (!user) throw new Error('Sign in to read notifications');
	await patch('content', inboxPath(user), n.shortname, READ());
}

/** Marks these notifications read in one request (a merged row of the inbox). */
export async function markManyRead(ns: ForumNotification[]): Promise<void> {
	const user = me();
	if (!user) throw new Error('Sign in to read notifications');
	await patchMany(
		'content',
		inboxPath(user),
		ns.map((n) => ({ shortname: n.shortname, attributes: READ() }))
	);
}

/**
 * Marks every unread notification read, one request per page of unread; rejects if any could
 * not be marked. dmart marks what it can when it refuses some of a request, and its answer names
 * only the first refusal, so a refused request is followed by reading the unread again: what was
 * sent and is still unread could not be marked, and is not sent again.
 */
export async function markAllRead(): Promise<void> {
	const user = me();
	if (!user) throw new Error('Sign in to read notifications');
	const sent = new Set<string>();
	const failed = new Set<string>();
	for (let round = 0; round < 20; round++) {
		const { records } = await query({
			type: 'search',
			subpath: inboxPath(user),
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['notification'],
			search: UNREAD,
			limit: MARK_PAGE
		});
		const todo: string[] = [];
		for (const { shortname } of records) {
			if (sent.has(shortname)) failed.add(shortname);
			else todo.push(shortname);
		}
		if (!todo.length) break;
		for (const s of todo) sent.add(s);
		let refused = false;
		try {
			await patchMany(
				'content',
				inboxPath(user),
				todo.map((shortname) => ({ shortname, attributes: READ() }))
			);
		} catch {
			refused = true; // the next round reads which ones
		}
		if (!refused && records.length < MARK_PAGE) break;
	}
	if (failed.size) throw new Error(`${failed.size} notification(s) could not be marked read`);
}

/** Where a notification leads: its thread, anchored at the reply when the target is one. */
export function notificationPath(n: Pick<ForumNotification, 'target'>): string | null {
	const at = parsePostSubpath(n.target.subpath);
	if (!at || !n.target.shortname) return null;
	if (at.thread === null)
		return threadUrl({ category: at.category, shortname: n.target.shortname });
	return `${threadUrl({ category: at.category, shortname: at.thread })}#${encodeURIComponent(n.target.shortname)}`;
}
