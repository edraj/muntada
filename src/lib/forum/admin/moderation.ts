// Staff moderation: the reports queue and the thread tools (pin, lock, move, hard delete).
// Staff write with `update` and the full body (spec §8: only member paths must patch), and
// every action that changes someone's post tells its author (notifyModeration) and is added to
// the moderation log once done (logAction: best effort, never undoes the action).
// A member may hold a dmart lock on their own post, which blocks everyone else's writes, so
// every staff write to a post is sent with `force: true` (unlock and retry once; review A-C1);
// moves and thread deletes get the same through $lib/dmart/tree.
import { slowSeconds } from '$lib/model/slowMode';
import { DmartError, getEntry, query, remove, update } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { deleteThreadTree, moveThreadTree, type ThreadLoc } from '$lib/dmart/tree';
import { settleMarksAfterMove } from '$lib/forum/duplicates';
import { logAction, postTitle } from '$lib/forum/modlog';
import { notifyModeration } from '$lib/forum/notifications';
import { allReportRecords } from '$lib/forum/reports';
import type { CategoryRef } from '$lib/model/access';
import { toReply, toReport, toThread } from '$lib/model/mappers';
import { threadSchemaName } from '$lib/model/names';
import { SUB, categoryPath, isShortname, parsePostSubpath, repliesSubpath } from '$lib/model/paths';
import type { Category, PostRef, Reply, Report, Thread } from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';
import { session } from '$lib/state/session.svelte';
import { WRITES_IN_FLIGHT, pool } from './pool';

export const REPORTS_PAGE = 20;

type Action = 'pinned' | 'locked' | 'deleted' | 'moved';

export function isReply(post: Thread | Reply): post is Reply {
	return !('postType' in post);
}

export function threadLoc(t: Thread): ThreadLoc {
	return { tier: t.tier, category: t.category, thread: t.shortname };
}

/** The thread as it reads once moved to `to`. */
export function movedThread(t: Thread, to: Category): Thread {
	const subpath = categoryPath(to.tier, to.key);
	return { ...t, ref: { subpath, shortname: t.shortname }, tier: to.tier, category: to.key };
}

/** Whether threads of `postType` may live in `c` (a category listing no types takes them all). */
export function allowsPostType(c: Category, postType: string): boolean {
	return c.post_types.length === 0 || c.post_types.includes(postType);
}

/**
 * A move target: another category whose folder accepts the thread's post type and that the
 * person moderates (`canModerate`: session.access.canModerate).
 */
export function canMoveTo(
	t: Thread,
	c: Category,
	canModerate: (c: CategoryRef) => boolean
): boolean {
	return c.key !== t.category && allowsPostType(c, t.postType) && canModerate(c);
}

/** Best effort: the action is done; a notice that fails to send must not undo or fail it. */
async function notify(target: Thread | Reply, action: Action): Promise<void> {
	const actor = session.user?.shortname;
	if (!actor) return;
	try {
		await notifyModeration(target, action, actor);
	} catch (e) {
		console.warn('montada: could not send the moderation notice', e);
	}
}

/* ---------------------------------------------------------------- reports */

export async function listReports(
	status: 'open' | 'resolved',
	o?: { offset?: number }
): Promise<Report[]> {
	const { records } = await query({
		type: 'search',
		subpath: SUB.reports,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['report'],
		// a report without a status is open (the mapper reads it that way too)
		search:
			status === 'resolved' ? '@payload.body.status:resolved' : '-@payload.body.status:resolved',
		sort_by: 'created_at',
		sort_type: 'descending',
		retrieve_json_payload: true,
		offset: o?.offset ?? 0,
		limit: REPORTS_PAGE
	});
	return records.map(toReport);
}

export async function resolveReport(r: Report, resolution: string): Promise<void> {
	await update('content', SUB.reports, r.shortname, {
		is_active: true,
		payload: {
			content_type: 'json',
			schema_shortname: 'report',
			body: {
				target: r.target,
				reason: r.reason,
				note: r.note,
				category: r.category,
				private: r.private,
				status: 'resolved',
				resolution
			}
		}
	});
	invalidate(SUB.reports);
	await logAction({
		action: 'report_resolved',
		target: r.target,
		category: r.category || null,
		private: r.private,
		reason: resolution,
		detail: { report: r.shortname, reason: r.reason }
	});
}

/**
 * Whether `r` is about thread `t` or one of its replies: the same category, and a target that
 * is the thread (by shortname) or has the thread as its parent. The tier a stored target names
 * is ignored: a thread that was moved between tiers leaves its reports' targets behind.
 */
export function isAboutThread(r: Report, t: Pick<Thread, 'category' | 'shortname'>): boolean {
	if (r.category !== t.category) return false;
	if (r.target.shortname === t.shortname) return true;
	return parsePostSubpath(r.target.subpath)?.thread === t.shortname;
}

/** Every report, open and resolved, filed under `category`. */
export async function categoryReports(category: string): Promise<Report[]> {
	const records = await allReportRecords(`@payload.body.category:${category}`);
	return records.map(toReport);
}

/** The reports about thread `t` and its replies. */
export async function reportsAbout(t: Thread): Promise<Report[]> {
	return (await categoryReports(t.category)).filter((r) => isAboutThread(r, t));
}

/**
 * Points reports at `to` with a full-body update each, up to WRITES_IN_FLIGHT at once; reports
 * already there are skipped. A refused write fails the call once the writes already started
 * are done, and no more start.
 */
export async function rerouteReports(
	reports: readonly Report[],
	to: { category: string; private: boolean }
): Promise<void> {
	const todo = reports.filter((r) => r.category !== to.category || r.private !== to.private);
	await pool(todo, WRITES_IN_FLIGHT, async (r) => {
		await update('content', SUB.reports, r.shortname, {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'report',
				body: {
					target: r.target,
					reason: r.reason,
					note: r.note,
					category: to.category,
					private: to.private,
					status: r.status,
					resolution: r.resolution
				}
			}
		});
	});
	if (reports.length) invalidate(SUB.reports);
}

/**
 * A post at `ref`, or, when it was moved since, the same shortname found in one of `scopes`
 * (one query each, never `/c` as a whole: a moderator's grants stop at the shared tiers).
 */
async function findPost(
	ref: PostRef,
	kind: 'thread' | 'reply',
	scopes: readonly string[]
): Promise<ResponseRecord | null> {
	const at = await query({
		type: 'search',
		subpath: ref.subpath,
		exact_subpath: true,
		filter_types: ['content'],
		filter_shortnames: [ref.shortname],
		retrieve_json_payload: true,
		limit: 1
	});
	const hit = at.records.find((r) => r.shortname === ref.shortname);
	if (hit) return hit;
	for (const scope of scopes) {
		const moved = await query({
			type: 'search',
			subpath: scope,
			filter_types: ['content'],
			filter_shortnames: [ref.shortname],
			retrieve_json_payload: true,
			limit: 10
		});
		const found = moved.records.find((r) => {
			const loc = parsePostSubpath(r.subpath);
			return r.shortname === ref.shortname && loc && (loc.thread === null) === (kind === 'thread');
		});
		if (found) return found;
	}
	return null;
}

/** The reported post and its thread; null when the post is gone. */
export async function loadReportTarget(
	r: Report,
	scopes: readonly string[]
): Promise<{ thread: Thread; reply: Reply | null } | null> {
	const loc = parsePostSubpath(r.target.subpath);
	if (!loc) return null;
	if (loc.thread === null) {
		const rec = await findPost(r.target, 'thread', scopes);
		return rec ? { thread: toThread(rec), reply: null } : null;
	}
	const rec = await findPost(r.target, 'reply', scopes);
	if (!rec) return null;
	const reply = toReply(rec);
	const t = await findPost(reply.thread, 'thread', scopes);
	return t ? { thread: toThread(t), reply } : null;
}

/* ---------------------------------------------------------------- thread tools */

type StoredEntry = {
	is_active?: boolean;
	payload?: { schema_shortname?: string; body?: unknown };
};

/**
 * Staff `update` with the full stored body (spec §8), re-read just before writing so a stale
 * copy is not written back. A member edit that lands between that read and this write is
 * still overwritten: the window is one round trip, which the full-body rule accepts.
 * Stored nulls are left out: dmart's update merges bodies and treats a null as "delete this
 * key", so sending them would only delete keys implicitly (the mappers read a missing
 * `accepted_reply`/`poll` as null anyway).
 */
async function setFlag(t: Thread, key: 'pinned' | 'locked', value: boolean): Promise<void> {
	const e = (await getEntry('content', t.ref.subpath, t.ref.shortname)) as StoredEntry | null;
	if (!e) throw new DmartError(`thread ${t.shortname} not found`, 404, 'not_found', 404);
	const stored = e.payload?.body && typeof e.payload.body === 'object' ? e.payload.body : {};
	const kept = Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== null));
	// staff locking or reopening it takes auto-close's mark away (model/autoClose.ts): a null is
	// how the update removes a key (sent only when there is one)
	const unmark =
		key === 'locked'
			? Object.fromEntries(
					(['closed_reason', 'closed_days'] as const).filter((k) => k in kept).map((k) => [k, null])
				)
			: {};
	await update(
		'content',
		t.ref.subpath,
		t.ref.shortname,
		{
			is_active: e.is_active !== false,
			payload: {
				content_type: 'json',
				schema_shortname: e.payload?.schema_shortname ?? threadSchemaName(t.postType),
				body: {
					fields: {},
					...kept,
					...unmark,
					[key]: value,
					// a lock or unlock by hand makes the lock staff's own: "Not a duplicate" leaves it
					// (model/duplicates.ts); null removes the key
					...(key === 'locked' && 'duplicate_locked' in kept ? { duplicate_locked: null } : {})
				}
			}
		},
		{ force: true }
	);
	invalidate(t.ref.subpath);
	// unpinning / unlocking is not news for the author
	if (value) await notify(t, key);
	await logAction({
		action: key === 'pinned' ? (value ? 'pin' : 'unpin') : value ? 'lock' : 'unlock',
		member: t.owner,
		target: t.ref,
		title: t.body.title,
		category: t.category
	});
}

export async function setPinned(t: Thread, v: boolean): Promise<void> {
	await setFlag(t, 'pinned', v);
}

export async function setLocked(t: Thread, v: boolean): Promise<void> {
	await setFlag(t, 'locked', v);
}

/**
 * Sets a thread's own slow mode (model/slowMode.ts; staff): `seconds` between a member's replies
 * there, or 0 to follow its category's again (a null in dmart's update drops the key). The same
 * whole-body update as a pin or a lock; not news for the author, not logged.
 */
export async function setThreadSlowMode(t: Thread, seconds: number): Promise<void> {
	const e = (await getEntry('content', t.ref.subpath, t.ref.shortname)) as StoredEntry | null;
	if (!e) throw new DmartError(`thread ${t.shortname} not found`, 404, 'not_found', 404);
	const stored = e.payload?.body && typeof e.payload.body === 'object' ? e.payload.body : {};
	const kept = Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== null));
	const value = slowSeconds(seconds) || null;
	await update(
		'content',
		t.ref.subpath,
		t.ref.shortname,
		{
			is_active: e.is_active !== false,
			payload: {
				content_type: 'json',
				schema_shortname: e.payload?.schema_shortname ?? threadSchemaName(t.postType),
				body: { fields: {}, ...kept, slow_mode_seconds: value }
			}
		},
		{ force: true }
	);
	invalidate(t.ref.subpath);
}

/** The side replies one round finds at once (the dmart page size for these queries). */
const RELEASE_PAGE = 100;

/**
 * Before a moderator hard-deletes `reply`, takes it out of the side replies' way: each reply
 * whose `parent` names it is rewritten without that parent (staff `update`, `force: true`), so
 * it returns to the main thread instead of becoming an orphan. A side reply of a reply that is
 * itself a side reply (a chain only the API can write) moves to that reply's own parent, so it
 * stays in its host's conversation. The body is the one the query just returned, minus its
 * nulls (dmart's update drops a key sent as null), with `parent` set to the new value; sent
 * as null it is how dmart's update removes the key. Rounds repeat until one finds nothing, so a
 * run that stopped part-way is finished by running it again. Returns how many were released.
 */
export async function releaseSideReplies(reply: Reply): Promise<number> {
	// the name goes into a search string: only a real shortname may
	if (!isShortname(reply.shortname)) return 0;
	const subpath = repliesSubpath(reply.thread);
	const parent = reply.body.parent || null;
	const released = new Set<string>();
	for (;;) {
		const { records } = await query({
			type: 'search',
			subpath,
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: `@payload.body.parent:${reply.shortname}`,
			retrieve_json_payload: true,
			limit: RELEASE_PAGE
		});
		if (records.length === 0) return released.size;
		for (const rec of records) {
			// still found after its update: dmart did not take the change; do not loop on it
			if (released.has(rec.shortname)) {
				throw new DmartError(
					`side reply ${rec.shortname} still names ${reply.shortname} after its update`,
					500,
					'release_failed',
					null
				);
			}
			const attrs = rec.attributes as StoredEntry & Record<string, unknown>;
			const stored = attrs.payload?.body;
			// never write a body that was not read: force would overwrite the reply's text
			if (!stored || typeof stored !== 'object') {
				throw new DmartError(
					`side reply ${rec.shortname} came back without its body`,
					500,
					'release_failed',
					null
				);
			}
			const kept = Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== null));
			await update(
				'content',
				subpath,
				rec.shortname,
				{
					is_active: attrs.is_active !== false,
					payload: {
						content_type: 'json',
						schema_shortname: 'reply',
						body: { ...kept, parent }
					}
				},
				{ force: true }
			);
			released.add(rec.shortname);
		}
	}
}

/**
 * Moderator delete: a thread with its replies and attachments (deleteThreadTree), or one reply,
 * whose side replies are released to the main thread first (releaseSideReplies).
 */
export async function hardDelete(post: Thread | Reply): Promise<void> {
	// what the log keeps of the post, taken before it is gone
	const record = {
		action: 'delete' as const,
		member: post.owner,
		target: post.ref,
		title: postTitle(post),
		category: parsePostSubpath(post.ref.subpath)?.category ?? null,
		detail: { kind: isReply(post) ? 'reply' : 'thread' }
	};
	if (isReply(post)) {
		await releaseSideReplies(post);
		await remove('content', post.ref.subpath, post.ref.shortname, { force: true });
		invalidate(post.ref.subpath);
	} else {
		await deleteThreadTree(threadLoc(post));
		invalidate(post.ref.subpath);
		invalidate(repliesSubpath(post.ref));
	}
	await notify(post, 'deleted');
	await logAction(record);
}

/**
 * Moves the thread, then each reply (their attachments travel with them), to `to`.
 * Resumable: after a failure, calling it again with the same thread finishes the move.
 */
export async function moveThread(
	t: Thread,
	to: Category,
	onProgress?: (d: number, n: number) => void
): Promise<void> {
	if (to.key === t.category) {
		// moveThreadTree would do nothing, and the author would get a false 'moved' notice
		throw new DmartError(`${t.shortname} is already in ${to.key}`, 400, 'same_category', null);
	}
	if (!allowsPostType(to, t.postType)) {
		throw new DmartError(`${to.key} does not accept ${t.postType} threads`, 400, 'post_type', null);
	}
	// before any write: only into a category the person moderates (dmart refuses it anyway)
	if (!session.access.canModerate(to)) {
		throw new DmartError(`you do not moderate ${to.key}`, 403, 'forbidden', 403);
	}
	// fail closed: reports are private before anything lands in a private category, and public
	// only once the move has finished; a failed run leaves them private, and running again
	// finishes both steps
	if (to.tier === 'priv')
		await rerouteReports(await reportsAbout(t), { category: to.key, private: true });
	await moveThreadTree(threadLoc(t), { tier: to.tier, category: to.key }, onProgress);
	await rerouteReports(await reportsAbout(t), { category: to.key, private: to.tier === 'priv' });
	invalidate(t.ref.subpath);
	invalidate(categoryPath(to.tier, to.key));
	const moved = movedThread(t, to);
	await notify(moved, 'moved');
	// once, when the move is complete (a resumed move logs when it finishes)
	await logAction({
		action: 'move',
		member: t.owner,
		target: moved.ref,
		title: t.body.title,
		category: to.key,
		detail: { from: t.category, to: to.key }
	});
	// the duplicate marks it touches stay true (forum/duplicates.ts); never fails the move
	await settleMarksAfterMove(moved, t.category, session.access.scopes).catch((e) =>
		console.warn('montada: duplicate marks after a move', e)
	);
}
