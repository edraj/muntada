import { getConfig } from '$lib/config';
import { create, patch, query, type ResponseEntry } from '$lib/dmart/client';
import { ensureFollowing } from '$lib/forum/follows';
import {
	notifyAccepted,
	notifyForReply,
	notifyMentions,
	notifyQuote,
	notifySideReply
} from '$lib/forum/notifications';
import { catOf, type CategoryRef } from '$lib/model/access';
import type { ThreadEvent } from '$lib/model/event';
import { toProfile } from '$lib/model/mappers';
import { MENTION_CH } from '$lib/markdown';
import { threadSchemaName } from '$lib/model/names';
import {
	categoryPath,
	isShortname,
	pendingPath,
	repliesSubpath,
	scheduledPath,
	SUB
} from '$lib/model/paths';
import { withPreviousVersion } from '$lib/model/revisions';
import { asSlowMode } from '$lib/model/slowMode';
import { cleanTag, MAX_TAGS } from '$lib/model/tags';
import type {
	Category,
	Poll,
	PostType,
	PostTypeField,
	Profile,
	Reply,
	ReplyBody,
	Thread,
	ThreadBody
} from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';
import { mediaFile } from './attachments';
import { AutomodBlockedError, automodOn, checkEdit, checkPlaced } from './automod';
import { pendingId, replacePlaceholders, uploadPending } from './media';
import { attachPreviewPictures, initialPreviews, keptDrafts, type PreviewDraft } from './previews';
import { AVATAR_SHORTNAME } from './profiles';
import { waitsForReview } from './queue';
import { recordWikiEdit } from './wiki';
export { MAX_TAGS, MAX_TAG_LENGTH } from '$lib/model/tags';

/*
 * Member write paths (spec §8): creates never carry `pinned`/`locked` (dmart refuses even
 * `false`), edits are `patch` requests with only the changed keys (and no schema, patchBody),
 * and a delete is a patch.
 */

export interface NewThreadInput {
	category: Category;
	postType: PostType;
	title: string;
	body: string;
	tags: string[];
	fields: Record<string, unknown>;
	poll: Poll | null;
	/** The thread's event (model/event.ts storedEvent), or null/absent for none. */
	event?: ThreadEvent | null;
	/**
	 * Publish later (feature 13): the thread waits in the author's /scheduled folder until then,
	 * and montada_jobs publishes it (forum/scheduled.ts). Absent or null: published now.
	 */
	publishAt?: Date | null;
	/**
	 * Link previews (round 3, forum/previews.ts) of the links alone on their lines: stored with
	 * the thread, their pictures uploaded as its attachments once it exists.
	 */
	previews?: readonly PreviewDraft[];
}

/**
 * `failedUploads` names the files that could not be attached (the post exists regardless).
 * `waiting`: the post waits for review (feature 8): it was made in the author's waiting folder,
 * and appears once a moderator approves it.
 */
export interface PostResult<T> {
	post: T;
	failedUploads: string[];
	waiting?: boolean;
	/**
	 * The forum's auto-moderation sent it to the approval queue (a held word, or a newcomer's
	 * link): it waits there like `waiting`, for every author.
	 */
	held?: boolean;
	/** The thread waits for its publish time (feature 13), in the author's /scheduled folder. */
	scheduled?: boolean;
}

/**
 * Where my new post is now, when the forum's auto-moderation may have acted on it (the plugin
 * acts before the create answers): its place, or the approval-queue folder it was moved to.
 * Throws AutomodBlockedError when it was removed (a blocked word), so the draft is kept.
 */
async function placedRef(
	ref: { subpath: string; shortname: string },
	at: { author: string; category: string; thread: string | null }
): Promise<{ ref: { subpath: string; shortname: string }; held: boolean }> {
	if (!automodOn()) return { ref, held: false };
	const r = await checkPlaced(ref, at);
	if (r.state === 'blocked') throw new AutomodBlockedError('post');
	return r.state === 'held' ? { ref: r.ref, held: true } : { ref, held: false };
}

/** Whether my new post of `kind` in `c` waits for review (the approval queue, feature 8). */
function waits(c: CategoryRef, kind: 'thread' | 'reply'): boolean {
	if (forum.settings?.features.review_new !== true) return false;
	return waitsForReview(
		{
			settings: forum.settings,
			role: session.role,
			roles: session.user?.roles ?? [],
			space: getConfig().space,
			suspended: session.suspended,
			access: session.access
		},
		c,
		kind
	);
}

export const MAX_TITLE_LENGTH = 200;

type ThreadChanges = Partial<Pick<ThreadBody, 'title' | 'body' | 'tags' | 'fields' | 'poll'>>;
type ReplyChanges = Partial<Pick<ReplyBody, 'body'>>;

const THREAD_EDITABLE = ['title', 'body', 'tags', 'fields', 'poll'] as const;
const REPLY_EDITABLE = ['body'] as const;

export function isReply(post: Thread | Reply): post is Reply {
	return 'thread' in post;
}

function me(): string {
	const u = session.user?.shortname;
	if (!u) throw new Error('Sign in to post');
	return u;
}

function content(schema: string, body: object): object {
	return { payload: { content_type: 'json', schema_shortname: schema, body } };
}

/**
 * A patch of the post's body only, never its schema: dmart keeps the stored schema and validates
 * the merged entry against it. A member's own update is allowed only with schema `reply` sent or
 * none (member_own), so sending a thread's `thread_*` schema would refuse its author's edit,
 * delete, accept and image link.
 */
async function patchBody(post: Thread | Reply, body: Record<string, unknown>): Promise<void> {
	await patch('content', post.ref.subpath, post.ref.shortname, {
		payload: { content_type: 'json', body }
	});
	invalidate(post.ref.subpath);
}

/** Side effects are best effort: the post already exists, so a failure is only logged. */
async function settle(what: string, calls: (() => Promise<void>)[]): Promise<void> {
	const results = await Promise.allSettled(calls.map(async (c) => c()));
	for (const r of results)
		if (r.status === 'rejected') console.warn(`montada: ${what} failed`, r.reason);
}

async function quietly(...calls: (() => Promise<void>)[]): Promise<void> {
	if (forum.settings?.features.notifications === false) return;
	await settle('notification', calls);
}

/** The author follows what they post in (unless they muted it); never fails the post. */
const followQuietly = (thread: Thread, user: string) =>
	settle('follow', [() => ensureFollowing(user, thread)]);

/** Each tag cleaned by the tag rule, empties dropped, deduplicated, at most MAX_TAGS. */
export function normalizeTags(tags: readonly string[]): string[] {
	const out: string[] = [];
	for (const t of tags) {
		const tag = cleanTag(t);
		if (tag && !out.includes(tag)) out.push(tag);
	}
	return out.slice(0, MAX_TAGS);
}

function emptyValue(v: unknown): boolean {
	return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/**
 * Coerces raw form values to what the post type's generated schema accepts. Empty optional
 * values are dropped; `errors` maps a field key to 'required' or 'invalid'.
 */
export function cleanFields(
	fields: readonly PostTypeField[],
	raw: Record<string, unknown>
): { values: Record<string, unknown>; errors: Record<string, 'required' | 'invalid'> } {
	const values: Record<string, unknown> = {};
	const errors: Record<string, 'required' | 'invalid'> = {};
	for (const f of fields) {
		const v = raw[f.key];
		if (f.type === 'boolean') {
			if (v === true || v === false) values[f.key] = v;
			else if (f.required) values[f.key] = false;
			continue;
		}
		if (emptyValue(v)) {
			if (f.required) errors[f.key] = 'required';
			continue;
		}
		const s = String(v).trim();
		switch (f.type) {
			case 'number': {
				const n = typeof v === 'number' ? v : Number(s);
				if (Number.isFinite(n)) values[f.key] = n;
				else errors[f.key] = 'invalid';
				break;
			}
			case 'url': {
				let ok: boolean;
				try {
					ok = /^https?:$/.test(new URL(s).protocol);
				} catch {
					ok = false;
				}
				if (ok) values[f.key] = s;
				else errors[f.key] = 'invalid';
				break;
			}
			case 'date':
				if (/^\d{4}-\d{2}-\d{2}$/.test(s)) values[f.key] = s;
				else errors[f.key] = 'invalid';
				break;
			case 'select':
				if ((f.options ?? []).some((o) => o.value === s)) values[f.key] = s;
				else errors[f.key] = 'invalid';
				break;
			default:
				values[f.key] = f.type === 'textarea' ? String(v) : s;
		}
	}
	return { values, errors };
}

export const MAX_POLL_OPTIONS = 10;

export type PollErrors = Partial<Record<'question' | 'options' | 'closes_at', string>>;

/**
 * Trims a poll from the editor: drops empty options, needs a question and 2..MAX_POLL_OPTIONS
 * options with unique keys, and a closing time (ISO, UTC) in the future when one is set.
 */
export function cleanPoll(poll: Poll, now: Date = new Date()): { poll: Poll; errors: PollErrors } {
	const errors: PollErrors = {};
	const question = poll.question.trim();
	const seen: string[] = [];
	const options = poll.options
		.map((o) => ({ key: o.key, label: o.label.trim() }))
		.filter((o) => o.label && o.key && !seen.includes(o.key) && seen.push(o.key));
	if (!question) errors.question = 'required';
	if (options.length < 2 || options.length > MAX_POLL_OPTIONS) errors.options = 'count';
	let closes_at: string | null = null;
	if (poll.closes_at) {
		const d = new Date(poll.closes_at);
		if (Number.isNaN(d.getTime())) errors.closes_at = 'invalid';
		else if (d.getTime() <= now.getTime()) errors.closes_at = 'past';
		else closes_at = d.toISOString();
	}
	return { poll: { question, options, multiple: poll.multiple === true, closes_at }, errors };
}

/**
 * After a post was created text-only (`stored`, placeholders reduced to alt text), uploads the
 * queued files referenced from `md` and patches the body with their URLs (failed ones stay alt
 * text). Not an edit: no `edited_at`. If that patch fails or never happens (tab closed, offline),
 * the stored post is still clean text, and every file that was not linked counts as failed.
 */
async function attachPending(
	post: Thread | Reply,
	md: string,
	stored: string,
	files: readonly File[]
): Promise<{ body: string; failed: string[] }> {
	if (stored === md) return { body: stored, failed: [] }; // no placeholders, nothing to upload
	const { urls, failed } = await uploadPending(post.ref, md, files);
	const body = replacePlaceholders(md, urls);
	if (body === stored) return { body: stored, failed };
	try {
		await patchBody(post, { body });
		return { body, failed };
	} catch (e) {
		console.warn('montada: could not link the uploaded images', e);
		const linked = files.filter((_f, i) => Object.hasOwn(urls, pendingId(i)));
		return { body: stored, failed: [...failed, ...linked.map((f) => f.name)] };
	}
}

/**
 * Creates a thread ("auto" shortname, schema `thread_<postType>`) in its category, then uploads
 * the queued files and patches the placeholders, then notifies @mentions.
 * The id of `files[i]` is `pendingId(i)` (see media.ts).
 */
export async function createThread(
	i: NewThreadInput,
	files: readonly File[] = []
): Promise<PostResult<Thread>> {
	const owner = me();
	// only the cards whose link still stands alone on a line of what is sent
	i = { ...i, previews: keptDrafts(i.body, i.previews) };
	// a thread published later waits in its author's /scheduled folder (where it goes then, the
	// category or the approval queue, is decided when it is due)
	const scheduled = i.publishAt ? i.publishAt.getTime() : null;
	// a new member's thread waits in its own folder while the approval queue holds it
	const waiting = scheduled === null && waits(i.category, 'thread');
	const subpath =
		scheduled !== null
			? scheduledPath(owner, i.category.key)
			: waiting
				? pendingPath(owner, i.category.key)
				: categoryPath(i.category.tier, i.category.key);
	const body = {
		title: i.title.trim(),
		// Created text-only: a `pending:` placeholder never reaches dmart (see attachPending).
		body: replacePlaceholders(i.body, {}),
		tags: normalizeTags(i.tags),
		deleted: false,
		accepted_reply: null,
		poll: forum.settings?.features.polls === false ? null : i.poll,
		fields: { ...(i.fields ?? {}) },
		// only while events are on (an older forum's update turns them on: model/event.ts)
		...(i.event && forum.settings?.features.events === true ? { event: i.event } : {}),
		...(scheduled !== null ? { publish_at: scheduled } : {}),
		...(i.previews?.length ? { previews: initialPreviews(i.previews) } : {})
	};
	// montada_guard refuses a post too soon under slow mode (SlowModeError: the seconds left)
	const rec = await create('content', subpath, 'auto', {
		is_active: true,
		...content(threadSchemaName(i.postType.key), body)
	}).catch((e) => {
		throw asSlowMode(e);
	});
	const shortname = rec?.shortname;
	if (!shortname) throw new Error('dmart did not return the new thread');
	// in its category: the forum's auto-moderation may have removed it or sent it for review
	const placed =
		scheduled === null && !waiting
			? await placedRef(
					{ subpath, shortname },
					{ author: owner, category: i.category.key, thread: null }
				)
			: { ref: { subpath, shortname }, held: false };
	const now = new Date();
	const thread: Thread = {
		uuid: rec.uuid ?? '',
		ref: placed.ref,
		shortname,
		tier: i.category.tier,
		category: i.category.key,
		postType: i.postType.key,
		owner,
		createdAt: now,
		updatedAt: now,
		body: { ...body, previews: undefined, pinned: false, locked: false }
	};
	const done = await attachPending(thread, i.body, body.body, files);
	if (i.previews?.length) thread.body.previews = await attachPreviewPictures(thread, i.previews);
	invalidate(subpath); // once the images are linked (with the patch's own, one refetch)
	if (placed.held) invalidate(placed.ref.subpath);
	thread.body.body = done.body;
	// a scheduled thread tells nobody yet: the plugin tells whom it mentions when it is published
	if (scheduled !== null) return { post: thread, failedUploads: done.failed, scheduled: true };
	// a waiting thread tells nobody, and is not followed yet: only its author and staff read it
	if (waiting || placed.held)
		return { post: thread, failedUploads: done.failed, waiting: true, held: placed.held };
	await Promise.all([
		quietly(() => notifyMentions(thread, done.body)),
		followQuietly(thread, owner)
	]);
	return { post: thread, failedUploads: done.failed };
}

/**
 * Whether a reply may go under `thread` (lock is enforced here, spec §13): a moderator of the
 * thread's category (`moderates`: access.canModerate(catOf(thread))) writes under a locked or
 * deleted one too. The category's reply power is checked apart (access.canReply).
 */
export function canReplyTo(thread: Thread, moderates: boolean): boolean {
	if (thread.body.deleted && !moderates) return false;
	return !thread.body.locked || moderates;
}

/**
 * Creates a reply entry under the thread, uploads its images, then notifies the thread owner,
 * the @mentioned users, a side reply's conversation and the author of a quoted reply.
 */
export async function createReply(
	thread: Thread,
	i: {
		body: string;
		quoteOf: string | null;
		parent?: string | null;
		/** Link previews (forum/previews.ts), as a thread's. */
		previews?: readonly PreviewDraft[];
	},
	files: readonly File[] = []
): Promise<PostResult<Reply>> {
	const owner = me();
	i = { ...i, previews: keptDrafts(i.body, i.previews) };
	if (!canReplyTo(thread, session.access.canModerate(catOf(thread))))
		throw new Error('This thread is closed for replies');
	if (typeof i.parent === 'string' && !isShortname(i.parent))
		throw new Error('Not a reply of this thread');
	// a new member's reply waits in its own folder while the approval queue holds it
	const waiting = waits(catOf(thread), 'reply');
	const subpath = waiting
		? pendingPath(owner, thread.category, thread.shortname)
		: repliesSubpath(thread.ref);
	const body = {
		body: replacePlaceholders(i.body, {}),
		quote_of: i.quoteOf,
		parent: i.parent ?? null,
		deleted: false,
		...(i.previews?.length ? { previews: initialPreviews(i.previews) } : {})
	};
	const rec = await create('content', subpath, 'auto', {
		is_active: true,
		...content('reply', body)
	}).catch((e) => {
		throw asSlowMode(e);
	});
	const shortname = rec?.shortname;
	if (!shortname) throw new Error('dmart did not return the new reply');
	// under its thread: the forum's auto-moderation may have removed it or sent it for review
	const placed = waiting
		? { ref: { subpath, shortname }, held: false }
		: await placedRef(
				{ subpath, shortname },
				{ author: owner, category: thread.category, thread: thread.shortname }
			);
	const now = new Date();
	const reply: Reply = {
		uuid: rec.uuid ?? '',
		ref: placed.ref,
		shortname,
		thread: { ...thread.ref },
		owner,
		createdAt: now,
		updatedAt: now,
		body: { ...body, previews: undefined }
	};
	const done = await attachPending(reply, i.body, body.body, files);
	if (i.previews?.length) reply.body.previews = await attachPreviewPictures(reply, i.previews);
	invalidate(subpath); // once the images are linked (with the patch's own, one refetch)
	if (placed.held) invalidate(placed.ref.subpath);
	reply.body.body = done.body;
	// a waiting reply tells nobody (its text would reach inboxes before review)
	if (waiting || placed.held)
		return { post: reply, failedUploads: done.failed, waiting: true, held: placed.held };
	await Promise.all([
		quietly(
			() => notifyForReply(thread, reply),
			() => notifyMentions(reply, done.body),
			...(reply.body.parent ? [() => notifySideReply(thread, reply)] : []),
			...(reply.body.quote_of ? [() => notifyQuote(thread, reply)] : [])
		),
		followQuietly(thread, owner)
	]);
	return { post: reply, failedUploads: done.failed };
}

/**
 * Whether `me` may accept `reply` as the answer: the thread's author on a Q&A thread, a
 * top-level reply (not a side reply), neither post deleted.
 */
export function canAccept(thread: Thread, reply: Reply, me: string | null): boolean {
	return (
		me !== null &&
		thread.owner === me &&
		isQa(thread) &&
		!reply.body.deleted &&
		!thread.body.deleted &&
		reply.body.parent === null
	);
}

function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Patches only the editable keys that differ from the post (no request when none do). When the
 * title or text changes, the same patch keeps the version it replaces: `revisions` is sent
 * whole (a patch replaces an array), with the current title and text appended and the oldest
 * dropped past MAX_REVISIONS (model/revisions.ts). Tags, fields and poll changes are not
 * versioned.
 */
export async function editPost(
	post: Thread | Reply,
	changes: ThreadChanges | ReplyChanges
): Promise<void> {
	const editable: readonly string[] = isReply(post) ? REPLY_EDITABLE : THREAD_EDITABLE;
	const current = post.body as unknown as Record<string, unknown>;
	const diff: Record<string, unknown> = {};
	for (const [k, raw] of Object.entries(changes)) {
		const v =
			k === 'title' && typeof raw === 'string'
				? raw.trim()
				: k === 'tags' && Array.isArray(raw)
					? normalizeTags(raw)
					: raw;
		if (!editable.includes(k) || v === undefined || same(v, current[k])) continue;
		if (k === 'fields' && v && typeof v === 'object') {
			// dmart deep-merges a patch: a key dropped from `fields` must be sent as null.
			const next: Record<string, unknown> = { ...(v as Record<string, unknown>) };
			for (const old of Object.keys((current.fields as object) ?? {}))
				if (!(old in next)) next[old] = null;
			diff[k] = next;
		} else diff[k] = v;
	}
	if (!Object.keys(diff).length) return;
	const now = new Date();
	if ('title' in diff || 'body' in diff) diff.revisions = withPreviousVersion(post, now);
	// R21: `edited_at` marks a content edit (pin, lock, accept and delete leave it alone).
	let at = now.toISOString();
	// On a thread that is or was a wiki, the author's new text is recorded as a wiki edit's is, and
	// dated by its record, so its history names who wrote each version (best effort: the author's
	// versions are kept anyway; without a record the edit is dated as any other).
	if (!isReply(post) && typeof post.body.wiki === 'boolean' && typeof diff.body === 'string') {
		const text = diff.body;
		await settle('wiki record', [
			async () => {
				at = (await recordWikiEdit(post, text)) ?? at;
			}
		]);
	}
	await patchBody(post, { ...diff, edited_at: at });
	// the forum's auto-moderation puts back the title and text of an edit with a blocked word
	if (automodOn() && ('title' in diff || 'body' in diff))
		await checkEdit(post.ref, {
			...(typeof diff.title === 'string' ? { title: diff.title } : {}),
			...(typeof diff.body === 'string' ? { body: diff.body } : {})
		});
}

/**
 * Edits a post whose new body may hold placeholders for `files`: uploads them to the post
 * first, then patches the changed keys (+ `edited_at`). The patched body never holds a
 * placeholder: a failed upload drops to its alt text. Resolves with the file names that failed.
 * If the patch itself fails, the stored post is unchanged but the uploads stay behind as
 * orphaned attachments (a retry uploads them again).
 */
export async function editPostWithUploads(
	post: Thread | Reply,
	changes: ThreadChanges | ReplyChanges,
	files: readonly File[]
): Promise<string[]> {
	let failed: string[] = [];
	const next = { ...changes };
	if (typeof next.body === 'string') {
		const up = await uploadPending(post.ref, next.body, files);
		next.body = replacePlaceholders(next.body, up.urls);
		failed = up.failed;
	}
	await editPost(post, next);
	return failed;
}

/**
 * Sets or removes a thread's event (the author's own update, or a moderator's): a body-only patch
 * of `event` (null takes it off). Not a content edit: no `edited_at`, no kept version.
 */
export async function setEvent(thread: Thread, event: ThreadEvent | null): Promise<void> {
	await patchBody(thread, { event });
}

/**
 * A member never hard-deletes a post: the body is cleared and the post marked deleted. Its kept
 * versions and its link previews go with the text (a null in a patch removes the key).
 */
export async function softDeletePost(post: Thread | Reply): Promise<void> {
	await patchBody(post, { deleted: true, body: '', revisions: null, previews: null });
}

/** Marks `reply` as the thread's accepted answer (null unaccepts) and notifies its author. */
export async function acceptAnswer(thread: Thread, reply: Reply | null): Promise<void> {
	// A null in a patch removes the key, which reads back as accepted_reply: null.
	await patchBody(thread, { accepted_reply: reply ? reply.shortname : null });
	if (reply) await quietly(() => notifyAccepted(thread, reply));
}

const ONE_MENTION_CH = new RegExp(`^${MENTION_CH}$`);

/** `@partial` right before the caret (group 1 is the partial username). */
export const MENTION_BEFORE_CARET = new RegExp(`(?<!${MENTION_CH}|@)@(${MENTION_CH}{1,64})$`);

/**
 * Profiles for @mention autocomplete: username prefix or display name containing `q`
 * (case-insensitive), without yourself. Only mention characters reach the search grammar.
 */
export async function suggestUsers(q: string, limit = 8): Promise<Profile[]> {
	const term = Array.from(q)
		.filter((ch) => ONE_MENTION_CH.test(ch))
		.join('')
		.slice(0, 64);
	if (!term) return [];
	const { records } = await query({
		type: 'search',
		subpath: SUB.profiles,
		filter_types: ['content'],
		filter_schema_names: ['profile'],
		// a deleted account's profile (inactive) is no one to mention
		search: `(@owner_shortname:${term}* or @payload.body.displayname:*${term}*) -@is_active:false`,
		retrieve_json_payload: true,
		retrieve_attachments: true,
		limit
	});
	const self = session.user?.shortname;
	return records
		.map((r) => ({
			...toProfile(r),
			// The avatar comes from the attachment, never from body.avatar (as in profiles.ts).
			avatar: mediaFile(r as unknown as ResponseEntry, AVATAR_SHORTNAME)
		}))
		.filter((p) => p.shortname && p.shortname !== self && !p.deleted);
}

/** Whether the post type of `thread` is a Q&A type. */
export function isQa(thread: Thread): boolean {
	return forum.settings?.post_types.find((pt) => pt.key === thread.postType)?.qa === true;
}

/** `> ` before every line: the markdown a quote of `md` inserts into a reply. */
export function quoteMarkdown(md: string): string {
	const text = md.trim();
	if (!text) return '';
	return (
		text
			.split('\n')
			.map((l) => (l.trim() ? `> ${l}` : '>'))
			.join('\n') + '\n\n'
	);
}
