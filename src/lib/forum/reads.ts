import { create, patch, query } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { parseDmartDate } from '$lib/model/mappers';
import { isShortname, readsPath, repliesSubpath, threadKey } from '$lib/model/paths';
import type { ReadRecord, Thread } from '$lib/model/types';
import { profileSince } from './profiles';

/** Only threads active in this many days count as unread. */
export const UNREAD_WINDOW_DAYS = 30;
/** A never-opened thread counts as unread for this many days after it was posted. */
export const NEW_THREAD_DAYS = 7;
export const READ_SCHEMA = 'read_record';
/** At most one write per thread this often while replies scroll into view. */
const DEFAULT_DELAY_MS = 3000;
const MAX_RETRIES = 5;
const MAX_BACKOFF_MS = 60_000;

const DAY_MS = 86_400_000;

/** "N new": the thread's replies minus the member's `seen`, never below zero. */
export function newCount(replies: number, rec: ReadRecord | undefined): number {
	return rec ? Math.max(0, replies - rec.seen) : 0;
}

/**
 * The Unread list rule (spec 6.2): a thread opened before with replies past the record, or one
 * posted in the last NEW_THREAD_DAYS and since the member joined that was never opened. Only
 * threads active in the last UNREAD_WINDOW_DAYS count. `joinedAt` null is a visitor: never.
 */
export function isUnread(
	t: { createdAt: Date; lastActivity: Date; replies: number },
	rec: ReadRecord | undefined,
	ctx: { now: Date; joinedAt: Date | null }
): boolean {
	if (!ctx.joinedAt) return false;
	const now = ctx.now.getTime();
	if (now - t.lastActivity.getTime() > UNREAD_WINDOW_DAYS * DAY_MS) return false;
	if (rec) return t.replies > rec.seen;
	return (
		now - t.createdAt.getTime() <= NEW_THREAD_DAYS * DAY_MS &&
		t.createdAt.getTime() >= ctx.joinedAt.getTime()
	);
}

/** Index of the first reply the member has not seen, or null (no record, or nothing unseen). */
export function firstUnreadIndex(rec: ReadRecord | undefined, total: number): number | null {
	return rec && rec.seen < total ? rec.seen : null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toReadRecord(r: ResponseRecord): ReadRecord {
	const b = (r.attributes as any)?.payload?.body ?? {};
	const at = typeof b.read_at === 'string' && b.read_at ? parseDmartDate(b.read_at) : new Date(0);
	return {
		key: r.shortname,
		threadSubpath: typeof b.thread_subpath === 'string' ? b.thread_subpath : '',
		seen: typeof b.seen === 'number' && b.seen > 0 ? Math.floor(b.seen) : 0,
		readAt: at
	};
}

/** The member's read records for the given thread keys, in one query. Empty keys are ignored. */
export async function fetchReads(user: string, keys: string[]): Promise<Map<string, ReadRecord>> {
	const wanted = [...new Set(keys.filter((k) => k !== ''))];
	const out = new Map<string, ReadRecord>();
	if (!wanted.length) return out;
	const { records } = await query({
		subpath: readsPath(user),
		exact_subpath: true,
		filter_shortnames: wanted,
		retrieve_json_payload: true,
		limit: wanted.length
	});
	for (const r of records) {
		if (r.shortname) out.set(r.shortname, toReadRecord(r));
	}
	return out;
}

/**
 * The member's read record of the thread at `path` ('/c/<tier>/<cat>/<thread>'), looked up by
 * that path (the record's `thread_subpath`) as soon as it is known: the thread page starts it
 * from the URL, alongside the thread's own read, instead of waiting for the thread's key.
 * `forKey` takes the key once the thread is in and keeps a record only if it is that thread's (a
 * thread posted again under the same name has a new key); otherwise the key is looked up as
 * fetchReads does, so a moved thread, whose record names its old path until its next write,
 * still finds it. A failed search counts as none found; a failed lookup by key rejects. A path
 * that isn't made of shortnames (a mistyped URL) never reaches the search.
 */
export function readAt(
	user: string,
	path: string
): { forKey(key: string): Promise<ReadRecord | null> } {
	const parts = path.split('/');
	const searchable = parts.length > 1 && parts[0] === '' && parts.slice(1).every(isShortname);
	const found: Promise<ReadRecord[]> = searchable
		? query({
				subpath: readsPath(user),
				exact_subpath: true,
				search: `@payload.body.thread_subpath:${path}`,
				retrieve_json_payload: true,
				limit: 2
			}).then(
				(res) => res.records.map(toReadRecord),
				() => []
			)
		: Promise.resolve([]);
	return {
		async forKey(key) {
			if (!key) return null;
			const hit = (await found).find((r) => r.key === key);
			return hit ?? (await fetchReads(user, [key])).get(key) ?? null;
		}
	};
}

/**
 * Collects `seen` per thread and saves it at most once per `delayMs` (debounced): the first write
 * of a thread creates its record (after checking the member has none yet), later ones patch it.
 * `seen` only goes up. A thread without a uuid has no key and is never written.
 * `thread_subpath` is the thread's own full path ('/c/<tier>/<cat>/<thread>', as follow records
 * store it); a record still naming another path (an older one, or a moved thread) is repaired on
 * the next write. `flush()` resolves true when a record was created or patched since the last
 * flush (by the flush itself or by the writer's own timer).
 * `know()` hands it the record a page has just read (null: none), so the first write needs no
 * lookup of its own; it never lowers what the writer knows already.
 */
export function seenWriter(
	user: string,
	opts?: { delayMs?: number }
): {
	see(thread: Thread, seen: number): void;
	know(thread: Thread, rec: ReadRecord | null): void;
	flush(): Promise<boolean>;
} {
	const delayMs = opts?.delayMs ?? DEFAULT_DELAY_MS;
	/** What dmart holds per key (after a create, patch or lookup). */
	const known = new Map<string, { seen: number; subpath: string }>();
	/** Keys read to have no record yet (`know(thread, null)`): the first write creates it. */
	const absent = new Set<string>();
	/** Not written yet. */
	const pending = new Map<string, { subpath: string; seen: number }>();
	let timer: ReturnType<typeof setTimeout> | null = null;
	let running: Promise<unknown> = Promise.resolve();
	/** A write happened since the last flush() reported. */
	let unreported = false;

	/** Writes what is pending; true when a record was created or patched. */
	async function writeAll(): Promise<boolean> {
		let retry = false;
		let wrote = false;
		const batch = [...pending];
		pending.clear();
		if (!batch.length) return false;
		try {
			const unknown = batch.map(([k]) => k).filter((k) => !known.has(k) && !absent.has(k));
			if (unknown.length) {
				for (const [k, r] of await fetchReads(user, unknown))
					known.set(k, { seen: r.seen, subpath: r.threadSubpath });
			}
			for (const [key, want] of batch) {
				const have = known.get(key);
				const readAt = new Date().toISOString();
				if (!have) {
					try {
						await create('content', readsPath(user), key, {
							is_active: true,
							payload: {
								content_type: 'json',
								schema_shortname: READ_SCHEMA,
								body: { thread_subpath: want.subpath, seen: want.seen, read_at: readAt }
							}
						});
						known.set(key, { seen: want.seen, subpath: want.subpath });
						absent.delete(key);
						wrote = unreported = true;
					} catch (e) {
						// Another tab created it meanwhile? Then patch it (upward); else the error stands.
						const existing = (await fetchReads(user, [key])).get(key);
						if (!existing) throw e;
						known.set(key, { seen: existing.seen, subpath: existing.threadSubpath });
						absent.delete(key);
						pending.set(key, {
							subpath: want.subpath,
							seen: Math.max(want.seen, pending.get(key)?.seen ?? 0)
						});
						retry = true;
					}
				} else if (want.seen > have.seen || want.subpath !== have.subpath) {
					const seen = Math.max(want.seen, have.seen);
					await patch('content', readsPath(user), key, {
						payload: { body: { thread_subpath: want.subpath, seen, read_at: readAt } }
					});
					known.set(key, { seen, subpath: want.subpath });
					wrote = unreported = true;
				}
			}
			// A lost create race left its write pending: do it now, as a patch.
			if (retry && (await writeAll())) wrote = true;
			return wrote;
		} catch (e) {
			// Put the unwritten ones back (without overriding newer sightings) and let the caller see it.
			for (const [k, v] of batch) if (!pending.has(k)) pending.set(k, v);
			throw e;
		}
	}

	let failures = 0;
	function schedule(ms: number): void {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			run().then(
				() => {
					failures = 0;
				},
				(e) => {
					console.warn('montada: could not save the read position', e);
					// Retry with a doubling delay, a few times, so one hiccup loses nothing.
					if (pending.size && ++failures <= MAX_RETRIES)
						schedule(Math.min(delayMs * 2 ** failures, MAX_BACKOFF_MS));
				}
			);
		}, ms);
	}

	function run(): Promise<boolean> {
		const next = running.then(writeAll);
		running = next.catch(() => {});
		return next;
	}

	return {
		see(thread, seen) {
			const key = threadKey(thread);
			if (!key) return;
			const prev = pending.get(key);
			pending.set(key, {
				subpath: repliesSubpath(thread.ref),
				seen: Math.max(seen, prev?.seen ?? 0)
			});
			schedule(delayMs);
		},
		know(thread, rec) {
			const key = threadKey(thread);
			if (!key) return;
			const have = known.get(key);
			if (rec) {
				if (!have || rec.seen > have.seen) {
					known.set(key, { seen: rec.seen, subpath: rec.threadSubpath });
					absent.delete(key);
				}
			} else if (!have) absent.add(key);
		},
		async flush() {
			if (timer) {
				clearTimeout(timer);
				timer = null;
			}
			await run();
			const wrote = unreported;
			unreported = false;
			return wrote;
		}
	};
}

/**
 * When the member joined the forum: the creation time of their profile entry; null without one.
 * It comes with their memoized profile (profileSince), so it costs no read of its own.
 */
export function joinedAt(user: string): Promise<Date | null> {
	return profileSince(user);
}
