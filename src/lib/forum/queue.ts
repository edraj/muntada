// The approval queue: posts from new members wait for review (2026-12-03 round, feature 8;
// moderation probe §5).
// - While the admin setting `features.review_new` is on, the member role carries no create grant
//   in the forum's categories: `<space>_trusted` does, and every member the forum had when the
//   queue was turned on got it. A newcomer (a member without it) creates its threads and replies
//   in its own waiting folder, /pending/<author>/<category>[/<thread>], which only it and staff
//   read (member_pending, mod_pending). dmart enforces all of it; this module only routes posts
//   there and lets staff review them.
// - Approve (staff) = move the waiting entry into place: dmart keeps its uuid, author and date,
//   and its attachments travel with it. Reject = delete it, with an optional reason. Both tell the
//   author and are logged. A newcomer is trusted once N posts were approved: at once when an
//   admin approves the Nth (only admins may change roles); a moderator's approval logs
//   `trust_due`, and an admin's browser grants it on its next page load (throttled).
// - Turning the queue on or off rewrites the member role's grants, which only a dmart global
//   admin may do: the admin settings card runs it through the server-admin prompt.
import { getConfig } from '$lib/config';
import {
	DmartError,
	getEntry,
	move,
	query,
	remove,
	update,
	type DmartOps,
	type ResponseRecord
} from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { isHeldReason, type HeldReason } from '$lib/model/automod';
import { powerAtLeast } from '$lib/model/customRoles';
import type { Access, CategoryRef } from '$lib/model/access';
import { parseDmartDate } from '$lib/model/mappers';
import { threadSchemaName } from '$lib/model/names';
import {
	QUEUE_READY,
	SUB,
	categoryPath,
	isShortname,
	pendingPath,
	standingPath,
	SUSPENSION
} from '$lib/model/paths';
import { buildRoles } from '$lib/model/permissions';
import { canReply as baseReply, canStart as baseStart } from '$lib/model/tiers';
import type { Category, ForumRole, ForumSettings, PostRef } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { accountOf, manageable } from './accounts';
import { countFor, logAction } from './modlog';
import { notifyMember, notifyPublished } from './notifications';
import { memberTagsState, type MemberTagsState } from './upgrade';

const MGMT = { space: 'management' } as const;
const USERS = '/users';
const ROLES = '/roles';
/** Posts reviewed at once: the queue lists the oldest this many. */
export const QUEUE_PAGE = 50;
/**
 * Records a listing reads at most (20 reads of QUEUE_PAGE): records the queue can't publish don't
 * count toward the page, so a flood of them can't hide a real post, nor make one listing endless.
 */
const QUEUE_SCAN = 1000;
/** Accounts written at once by the turn-on (dmart may cap a page lower: paging follows it). */
const PAGE = 200;
export const REVIEW_POSTS_DEFAULT = 3;
export const REVIEW_POSTS_MAX = 20;
const TRUST_SWEEP_KEY = 'montada.queue.trust';
const TRUST_SWEEP_MS = 5 * 60_000;
/** How far back an admin's browser looks for moderators' "ready to be trusted" entries. */
const TRUST_DUE_DAYS = 90;

const space = () => getConfig().space;
export const trustedRole = (s: string) => `${s}_trusted`;

/** The queue's setting: on, and how many approved posts make a newcomer trusted. */
export function queueSetting(s: ForumSettings | null | undefined): {
	on: boolean;
	posts: number;
	applying: 'on' | 'off' | null;
	enforced: boolean;
} {
	const f = s?.features;
	const n = Number(f?.review_posts);
	const applying =
		f?.review_applying === 'on' || f?.review_applying === 'off' ? f.review_applying : null;
	const on = f?.review_new === true;
	return {
		// the app routes newcomers' posts to /pending from the first save of a turn-on
		on,
		posts: Number.isInteger(n) && n >= 1 && n <= REVIEW_POSTS_MAX ? n : REVIEW_POSTS_DEFAULT,
		// a turn-on or turn-off that has not finished (run it again)
		applying,
		// what the member role holds on the server: grants off only once a turn-on finished
		enforced: on && applying === null
	};
}

/**
 * Whether `who`'s new thread (`kind: 'thread'`) or reply in `c` waits for review (pure): the queue
 * is on, the person is a plain member (staff never wait; a suspended one posts nothing), not
 * trusted, and no custom role of theirs lets them start (or reply) in that category: those post
 * through their role's own grant.
 */
export function waitsForReview(
	i: {
		settings: ForumSettings | null | undefined;
		role: ForumRole;
		roles: readonly string[];
		space: string;
		suspended?: boolean;
		access: Pick<Access, 'level'>;
	},
	c: CategoryRef,
	kind: 'thread' | 'reply'
): boolean {
	if (!queueSetting(i.settings).on || i.role !== 'member' || i.suspended) return false;
	if (i.roles.includes(trustedRole(i.space))) return false;
	return !powerAtLeast(i.access.level(c), kind === 'thread' ? 'start' : 'reply');
}

/* ------------------------------------------------------------------ waiting posts */

export interface Waiting {
	author: string;
	category: string;
	/** The thread a waiting reply answers; null for a waiting thread. */
	thread: string | null;
	shortname: string;
	/** Where it waits (subpath under /pending, and shortname). */
	ref: PostRef;
	kind: 'thread' | 'reply';
	schema: string;
	title: string;
	body: string;
	createdAt: Date;
	/** dmart's updated_at as read: approve refuses a post changed since (what was shown). */
	updated: string;
	/** The reply it quotes (a reply's `quote_of`). */
	quoteOf: string | null;
	/**
	 * Why the forum's auto-moderation sent it here (a held word, or a newcomer's link), when it
	 * did (model/automod.ts); null for a post the queue holds for its newcomer author.
	 */
	held: HeldReason | null;
	/**
	 * Why the queue can't publish it (null: it can): it sits elsewhere than
	 * /pending/<author>/<category>[/<thread>] (`place`), its schema isn't a thread schema at a
	 * category or `reply` under a thread (`schema`), or its payload isn't a JSON object
	 * (`payload`). Only made outside the app; staff see it, to delete it (removeMalformed).
	 */
	problem: WaitingProblem | null;
}

export type WaitingProblem = 'place' | 'schema' | 'payload';

type Stored = Record<string, unknown>;
const isObject = (v: unknown): v is Stored =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Parses `/pending/<author>/<category>[/<thread>]` (pure); null for anything else. */
export function parsePendingSubpath(
	subpath: string
): { author: string; category: string; thread: string | null } | null {
	const parts = subpath.split('/').filter(Boolean);
	if (parts[0] !== 'pending' || parts.length < 3 || parts.length > 4) return null;
	if (!parts.slice(1).every(isShortname)) return null;
	return { author: parts[1], category: parts[2], thread: parts[3] ?? null };
}

/**
 * A record under /pending as the queue reads it (pure). Never dropped: one the queue can't publish
 * carries its `problem`, and its author is the folder it sits in (the only one its maker may
 * write: member_pending's __current_user__ is a whole path segment) or else its dmart owner.
 */
function toWaiting(rec: ResponseRecord): Waiting {
	const at = parsePendingSubpath(rec.subpath);
	const parts = rec.subpath.split('/').filter(Boolean);
	const a = (rec.attributes ?? {}) as Stored;
	const payload = isObject(a.payload) ? a.payload : {};
	const body = isObject(payload.body) ? payload.body : null;
	const schema = str(payload.schema_shortname);
	const kind = at?.thread ? 'reply' : 'thread';
	const owner = str(a.owner_shortname);
	let problem: WaitingProblem | null = null;
	if (!at) problem = 'place';
	else if (kind === 'thread' ? !schema.startsWith('thread_') : schema !== 'reply')
		problem = 'schema';
	else if (payload.content_type !== 'json' || !body) problem = 'payload';
	return {
		author:
			at?.author ?? (isShortname(parts[1] ?? '') ? parts[1] : isShortname(owner) ? owner : ''),
		category: at?.category ?? parts[2] ?? '',
		thread: at?.thread ?? null,
		shortname: rec.shortname,
		ref: { subpath: rec.subpath, shortname: rec.shortname },
		kind,
		schema,
		title: str(body?.title),
		body: str(body?.body),
		createdAt: parseDmartDate(str(a.created_at)),
		updated: str(a.updated_at),
		quoteOf: str(body?.quote_of) || null,
		held: isHeldReason(body?.held) ? body.held : null,
		problem
	};
}

export interface WaitingList {
	/** The oldest posts the queue can publish, at most QUEUE_PAGE. */
	items: Waiting[];
	/** What it can't publish among the records read, oldest first (staff delete these). */
	malformed: Waiting[];
	/** How many records wait under /pending in all. */
	total: number;
}

/**
 * The oldest waiting posts (staff): read page by page until a full page of posts the queue can
 * publish, the end, or QUEUE_SCAN records; with what it can't publish among them, and the total.
 */
export async function listWaiting(): Promise<WaitingList> {
	const items: Waiting[] = [];
	const malformed: Waiting[] = [];
	let total = 0;
	let read = 0;
	for (;;) {
		const page = await query({
			type: 'search',
			subpath: SUB.pending,
			filter_types: ['content'],
			sort_by: 'created_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			retrieve_total: true,
			offset: read,
			limit: QUEUE_PAGE
		});
		if (read === 0) total = page.total;
		for (const w of page.records.map(toWaiting)) (w.problem ? malformed : items).push(w);
		read += page.records.length;
		if (items.length >= QUEUE_PAGE || page.records.length < QUEUE_PAGE || read >= QUEUE_SCAN) break;
	}
	return { items: items.slice(0, QUEUE_PAGE), malformed, total: Math.max(total, read) };
}

/** listWaiting's first page through the shared cache (tagged with /pending). */
export function cachedWaiting(): Cached<WaitingList> {
	return cached('queue:waiting', [SUB.pending], () => listWaiting());
}

/** `user`'s own waiting posts in `category` (its threads), or under `thread` (its replies). */
export async function myWaiting(
	user: string,
	category: string,
	thread: string | null
): Promise<Waiting[]> {
	if (![user, category, ...(thread ? [thread] : [])].every(isShortname)) return [];
	const { records } = await query({
		type: 'search',
		subpath: pendingPath(user, category, thread),
		exact_subpath: true,
		filter_types: ['content'],
		sort_by: 'created_at',
		sort_type: 'ascending',
		retrieve_json_payload: true,
		limit: QUEUE_PAGE
	});
	// what the queue can't publish isn't a post of theirs (only staff are shown it)
	return records.map(toWaiting).filter((w) => !w.problem);
}

export function cachedMyWaiting(
	user: string,
	category: string,
	thread: string | null
): Cached<Waiting[]> {
	const path = pendingPath(user, category, thread);
	return cached(`queue:mine:${path}`, [path], () => myWaiting(user, category, thread));
}

/* ------------------------------------------------------------------ review */

/** Why a waiting post can't go where it asks (the reviewer is told; it stays waiting). */
export type ApproveRefusal =
	| 'malformed'
	| 'changed'
	| 'gone'
	| 'category_gone'
	| 'not_yours'
	| 'post_type'
	| 'not_allowed'
	| 'thread_gone'
	| 'thread_closed';

export class ApproveError extends Error {
	constructor(readonly reason: ApproveRefusal) {
		super(`queue.refused_${reason}`);
	}
}

/**
 * Where an approved post goes (pure checks plus the thread read for a reply): its category's
 * folder (a thread) or its thread (a reply), only where a member of the base role may post that
 * kind of post (the newcomer's own grants would have), into a category the reviewer moderates,
 * a thread that is still there and open, and with a schema the place takes.
 */
export async function destinationOf(
	w: Waiting,
	cat: Category | null,
	canModerate: (c: CategoryRef) => boolean
): Promise<string> {
	return (await placeOf(w, cat, canModerate)).dest;
}

/** destinationOf, with the owner of the thread a reply answers (its alert's recipient). */
async function placeOf(
	w: Waiting,
	cat: Category | null,
	canModerate: (c: CategoryRef) => boolean
): Promise<{ dest: string; threadOwner: string | null }> {
	if (!cat) throw new ApproveError('category_gone');
	if (!canModerate(cat)) throw new ApproveError('not_yours');
	const folder = categoryPath(cat.tier, cat.key);
	if (w.kind === 'thread') {
		const types = cat.post_types;
		const ok =
			w.schema.startsWith('thread_') &&
			(types.length === 0 || types.map(threadSchemaName).includes(w.schema));
		if (!ok) throw new ApproveError('post_type');
		if (!baseStart('member', cat.tier)) throw new ApproveError('not_allowed');
		return { dest: folder, threadOwner: null };
	}
	if (w.schema !== 'reply') throw new ApproveError('post_type');
	if (!baseReply('member', cat.tier)) throw new ApproveError('not_allowed');
	const t = (await getEntry('content', folder, w.thread!)) as {
		owner_shortname?: unknown;
		payload?: { body?: { locked?: unknown; deleted?: unknown } };
	} | null;
	if (!t) throw new ApproveError('thread_gone');
	if (t.payload?.body?.locked === true || t.payload?.body?.deleted === true)
		throw new ApproveError('thread_closed');
	return {
		dest: `${folder}/${w.thread}`,
		threadOwner: typeof t.owner_shortname === 'string' ? t.owner_shortname : null
	};
}

/**
 * Approves `w` (staff): moved into place (force: a lock the author holds on it is broken), then
 * the author is told and the log keeps it. Then, once `posts` of the author's posts are approved,
 * trusts them: at once when the reviewer is an admin (`isAdmin`), else by logging `trust_due` for
 * an admin's browser to grant. Returns the post where it is now and whether the author is trusted
 * (`true`), due (`'due'`) or not yet (`false`).
 */
export async function approve(
	w: Waiting,
	o: {
		category: Category | null;
		canModerate: (c: CategoryRef) => boolean;
		posts: number;
		isAdmin: boolean;
		known: readonly string[];
	}
): Promise<{ ref: PostRef; trusted: boolean | 'due' }> {
	if (w.problem) throw new ApproveError('malformed');
	// what is approved is what the reviewer saw: not a version its author changed since
	const now = (await getEntry('content', w.ref.subpath, w.shortname)) as {
		updated_at?: unknown;
	} | null;
	if (!now) throw new ApproveError('gone');
	if (w.updated && now.updated_at !== w.updated) throw new ApproveError('changed');
	const { dest, threadOwner } = await placeOf(w, o.category, o.canModerate);
	const ref = { subpath: dest, shortname: w.shortname };
	await move('content', w.ref, ref, { force: true });
	invalidate(SUB.pending);
	invalidate(w.ref.subpath);
	invalidate(dest);
	const title = w.title || w.body.slice(0, 120);
	await logAction({
		action: 'approve',
		member: w.author,
		target: ref,
		title,
		category: w.category
	});
	await notifyMember(w.author, 'approved', { target: ref, excerpt: title });
	// what a post sends when it appears: its thread's owner, the people it mentions and quotes
	await notifyPublished({
		ref,
		author: w.author,
		body: w.body,
		threadOwner,
		quoteOf: w.quoteOf
	});
	let trusted: boolean | 'due' = false;
	try {
		if (o.isAdmin) {
			// on what the forum holds, never on log entries (any staff member can write those)
			if ((await livePosts(w.author)) >= o.posts) trusted = await trust(w.author, o.known);
		} else if ((await countFor(w.author, 'approve')) >= o.posts) {
			// a hint for an admin's browser, which checks the live posts before trusting
			await logAction({ action: 'trust_due', member: w.author });
			trusted = 'due';
		}
	} catch (e) {
		console.warn('montada: could not count the approvals of', w.author, e);
	}
	return { ref, trusted };
}

/**
 * Rejects `w` (staff): deleted, the author told (with the reason, if any), the log keeps it
 * (private when its category, `cat`, is).
 */
export async function reject(w: Waiting, reason: string, cat?: Category | null): Promise<void> {
	await remove('content', w.ref.subpath, w.ref.shortname, { force: true });
	invalidate(SUB.pending);
	invalidate(w.ref.subpath);
	const why = reason.trim().slice(0, 1000);
	const title = w.title || w.body.slice(0, 120);
	await logAction({
		action: 'reject',
		member: w.author,
		title,
		category: w.category,
		reason: why,
		private: cat?.tier === 'priv'
	});
	// the post is gone: the notice names its category (no link)
	await notifyMember(w.author, 'rejected', {
		target: { subpath: SUB.categories, shortname: w.category },
		excerpt: why || title
	});
}

/**
 * Deletes records the queue can't publish (staff; `ws` from listWaiting's `malformed`): each one
 * (force: a lock its maker holds doesn't stop it; one already gone counts as removed), then one
 * log entry per author with how many. The entry names no category and no title (the path's
 * segments are its maker's choice), so it is never private: a built-in moderator may write it.
 * No one is told: they aren't posts the app made. Refuses a post the queue can publish (that is
 * reject's), deleting nothing.
 */
export async function removeMalformed(ws: readonly Waiting[]): Promise<void> {
	if (ws.some((w) => !w.problem)) throw new Error('only records the queue cannot publish');
	const byAuthor = new Map<string, number>();
	for (const w of ws) {
		try {
			await remove('content', w.ref.subpath, w.ref.shortname, { force: true });
		} catch (e) {
			const gone = e instanceof DmartError && (e.status === 404 || e.code === 404);
			if (!gone) throw e;
		} finally {
			invalidate(w.ref.subpath);
		}
		byAuthor.set(w.author, (byAuthor.get(w.author) ?? 0) + 1);
	}
	invalidate(SUB.pending);
	for (const [author, n] of byAuthor)
		await logAction({
			action: 'reject',
			member: author || null,
			category: null,
			private: false,
			detail: { malformed: n }
		});
}

/**
 * How many live posts (threads and replies, not deleted) `user` owns under /c (forum admins: one
 * query, its total). A newcomer creates nothing there itself while the queue holds it, so these
 * are the posts staff published for it (a move keeps the author); the trust decisions rest on
 * them, not on the log, which any staff member can append to.
 */
export async function livePosts(user: string): Promise<number> {
	if (!isShortname(user)) return 0;
	const { records, total } = await query({
		type: 'search',
		subpath: SUB.c,
		filter_types: ['content'],
		search: `@owner_shortname:${user} -@payload.body.deleted:true`,
		retrieve_total: true,
		limit: 1
	});
	return total >= 0 ? total : records.length;
}

/**
 * Gives `user` the trusted role (forum admins): refused as any account change (manageable); a
 * no-op for an account that holds it already. Read just before the write, with its suspension
 * record: a suspended account, or one whose suspension is under way (the record is written before
 * the roles), gets the role in its record instead, so its lift gives it back (false: not trusted
 * yet). Returns whether the account is trusted now.
 */
export async function trust(user: string, known: readonly string[]): Promise<boolean> {
	const s = space();
	const { roles } = await manageable(user, known);
	if (roles.includes(trustedRole(s))) return true;
	const rec = (await getEntry('content', standingPath(user), SUSPENSION)) as {
		payload?: { body?: Stored };
	} | null;
	const body = rec?.payload?.body;
	if (roles.includes(`${s}_suspended`) || body) {
		const back = Array.isArray(body?.roles) ? (body.roles as string[]) : [];
		if (body && !back.includes(trustedRole(s))) {
			await update('content', standingPath(user), SUSPENSION, {
				is_active: true,
				payload: {
					content_type: 'json',
					schema_shortname: 'suspension',
					body: { ...body, roles: [...back, trustedRole(s)] }
				}
			});
			invalidate(standingPath(user));
			await logAction({ action: 'trust', member: user, detail: { on_lift: true } });
		}
		return false;
	}
	await update('user', USERS, user, { roles: [...roles, trustedRole(s)] }, MGMT);
	await logAction({ action: 'trust', member: user });
	return true;
}

/**
 * Trusts the members a moderator's approvals made ready (`trust_due` in the last 90 days) that
 * aren't yet (forum admins). An entry counts only when its writer (its dmart owner, which no one
 * can forge) holds the built-in moderator or admin role now and isn't the member it names: a
 * custom role's holder may append to the log. Even then the entries are hints: each member is
 * trusted only once it owns `posts` live posts (livePosts). Returns who it trusted; one that
 * fails is left for the next run.
 */
export async function sweepTrustDue(
	known: readonly string[],
	posts: number,
	now = new Date()
): Promise<string[]> {
	const s = space();
	const from = new Date(now.getTime() - TRUST_DUE_DAYS * 86_400_000);
	const { records } = await query({
		type: 'search',
		subpath: SUB.modlog,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['mod_log'],
		search: `@payload.body.action:trust_due ${dateRange('created_at', from)}`,
		retrieve_json_payload: true,
		limit: 200
	});
	const staff = new Map<string, boolean>();
	const isStaff = async (owner: string): Promise<boolean> => {
		if (!staff.has(owner)) {
			const a = await accountOf(owner).catch(() => null);
			staff.set(
				owner,
				!!a && (a.roles.includes(`${s}_moderator`) || a.roles.includes(`${s}_admin`))
			);
		}
		return staff.get(owner)!;
	};
	const members = new Set<string>();
	for (const r of records) {
		const a = (r.attributes ?? {}) as Stored;
		const body = isObject(a.payload) && isObject(a.payload.body) ? a.payload.body : {};
		const member = str(body.member);
		const owner = str(a.owner_shortname);
		if (body.action !== 'trust_due' || !isShortname(member) || !isShortname(owner)) continue;
		if (owner === member || members.has(member)) continue;
		if (await isStaff(owner)) members.add(member);
	}
	const done: string[] = [];
	for (const m of members) {
		try {
			const { roles } = await manageable(m, known).catch(() => ({ roles: [] as string[] }));
			if (!roles.length || roles.includes(trustedRole(s))) continue;
			if ((await livePosts(m)) < posts) continue;
			if (await trust(m, known)) done.push(m);
		} catch (e) {
			console.warn(`montada: could not trust ${m}`, e);
		}
	}
	return done;
}

/** sweepTrustDue at most once per 5 minutes in this browser, once the queue exists; never rejects. */
export async function maybeTrustSweep(known: readonly string[], posts: number): Promise<void> {
	try {
		const last = Number(localStorage.getItem(TRUST_SWEEP_KEY) ?? 0);
		if (Date.now() - last < TRUST_SWEEP_MS) return;
		localStorage.setItem(TRUST_SWEEP_KEY, String(Date.now()));
	} catch {
		// no storage: sweep
	}
	try {
		if ((await probeQueue()) !== 'ready') return;
		await sweepTrustDue(known, posts);
	} catch (e) {
		console.warn('montada: the trust sweep failed', e);
	}
}

/* ------------------------------------------------------------------ turning it on and off */

/**
 * Gives the trusted role to every member who lacks it (as a dmart global admin: `ops`, the
 * server-admin prompt's session, which sees and may change every account), and adds it to the
 * roles each suspension record will give back. Each account is read again just before its write,
 * so one suspended (or trusted) since its page was read is left alone: a suspension's record gets
 * the role in the second pass. Paged; running it again finishes it.
 */
export async function trustEveryone(
	ops: DmartOps,
	onProgress?: (done: number) => void
): Promise<number> {
	const s = space();
	const t = trustedRole(s);
	let done = 0;
	const seen = new Set<string>();
	for (;;) {
		const { records } = await ops.query(
			{
				type: 'search',
				subpath: USERS,
				filter_types: ['user'],
				search: `@roles:${s}_member -@roles:${t}`,
				sort_by: 'shortname',
				sort_type: 'ascending',
				limit: PAGE,
				retrieve_total: false
			},
			MGMT
		);
		const todo = records.filter((r) => !seen.has(r.shortname));
		if (!todo.length) break;
		for (const r of todo) {
			seen.add(r.shortname);
			const now = (await ops.getEntry('user', USERS, r.shortname, MGMT)) as Stored | null;
			const roles = Array.isArray(now?.roles) ? (now.roles as string[]) : [];
			if (!roles.includes(`${s}_member`) || roles.includes(t) || roles.includes(`${s}_suspended`))
				continue;
			await ops.update('user', USERS, r.shortname, { roles: [...roles, t] }, MGMT);
			done++;
			onProgress?.(done);
		}
	}
	// suspended members: lifting gives back what the record names
	const { records: held } = await ops.query(
		{
			type: 'search',
			subpath: SUB.standing,
			filter_types: ['content'],
			filter_shortnames: [SUSPENSION],
			retrieve_json_payload: true,
			limit: 1000
		},
		{ space: s }
	);
	for (const r of held) {
		const user = r.subpath.split('/').filter(Boolean)[1] ?? '';
		const body = (((r.attributes as Stored | undefined)?.payload as Stored | undefined)?.body ??
			{}) as Stored;
		const roles = Array.isArray(body.roles) ? (body.roles as string[]) : [];
		if (!isShortname(user) || roles.includes(t)) continue;
		await ops.update(
			'content',
			standingPath(user),
			SUSPENSION,
			{
				is_active: true,
				payload: {
					content_type: 'json',
					schema_shortname: 'suspension',
					body: { ...body, roles: [...roles, t] }
				}
			},
			{ space: s }
		);
	}
	return done;
}

/**
 * The features a settings form saves, with every queue key (`review_*`) as stored, never as the
 * form loaded it (pure): only the queue card changes those, and a stale `review_applying` written
 * back would let "Update forum" give the member role its grants back while the queue is on.
 */
export function keepQueueFeatures(
	form: ForumSettings['features'],
	stored: ForumSettings['features']
): ForumSettings['features'] {
	const out = Object.fromEntries(
		Object.entries(form).filter(([k]) => !k.startsWith('review_'))
	) as Stored;
	for (const [k, v] of Object.entries(stored)) if (k.startsWith('review_')) out[k] = v;
	return out as ForumSettings['features'];
}

/** What the queue's switch saves (merged into the stored `features`). */
export type QueueSave = (features: {
	review_new?: boolean;
	review_posts?: number;
	review_applying?: 'on' | 'off' | null;
}) => Promise<void>;

/**
 * Turns the approval queue on or off (forum admins, with a dmart global admin's `ops` for the role
 * writes), in the order that never leaves a member unable to post, each step marked so an
 * interrupted run shows as unfinished (`review_applying`) and is run again:
 * - on: the setting first (newcomers' posts then wait in /pending, which they may always write),
 *   then every member trusted, then the member role's create grants off, then the mark cleared;
 * - off: marked, the member role's grants back, then the setting off and the mark cleared.
 * While a run is unfinished, "Update forum" leaves the member role's grants on (queueSetting's
 * `enforced`).
 */
export async function applyQueue(
	ops: DmartOps,
	on: boolean,
	posts: number,
	save: QueueSave,
	onProgress?: (done: number) => void
): Promise<void> {
	if (on) {
		await save({ review_new: true, review_posts: posts, review_applying: 'on' });
		await trustEveryone(ops, onProgress);
		await writeMemberRole(ops, true);
		await save({ review_applying: null });
	} else {
		await save({ review_applying: 'off' });
		await writeMemberRole(ops, false);
		await save({ review_new: false, review_applying: null });
	}
}

/**
 * Rewrites the member role's grants for the queue on or off (as a dmart global admin: `ops`):
 * off, the member role creates threads and replies itself; on, only the trusted role does. The
 * same definition "Update forum" converges to (buildRoles with the stored setting).
 */
export async function writeMemberRole(ops: DmartOps, on: boolean): Promise<void> {
	const s = space();
	const member = buildRoles(s, { queue: on }).find((r) => r.shortname === `${s}_member`)!;
	await ops.update('role', ROLES, member.shortname, { permissions: member.permissions }, MGMT);
}

/* ------------------------------------------------------------------ readiness */

/** Whether "Update forum" has added the queue: one read of its marker (as probeModLog). */
export async function probeQueue(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, QUEUE_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

export function cachedQueueState(): Cached<MemberTagsState> {
	return cached('queue:state', [SUB.settings], probeQueue);
}
