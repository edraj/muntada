// Auto-close (round 3, feature 13), a pass of montada_jobs (jobs.mjs runs it after its own work,
// as the same jobs account, over the same REST client). A category whose admin set "Close threads
// after N days without new posts" (`auto_close_days` on its /categories entry) has each open
// thread locked once nothing was written in it for N days: the thread entry itself unchanged
// since (its `updated_at`: posting it, an edit, staff reopening it, an approval from the queue)
// and no reply written or changed since. The lock is a patch of `locked`, `closed_reason: "auto"`
// and `closed_days` (the thread then reads "Closed automatically after N days without new
// posts"), logged in the moderation log by the jobs account. Pinned threads and events not over
// yet are left open; staff reopening one clears the mark (forum/admin/moderation.ts setFlag), and
// that write restarts its N days.
//
// Cheap and bounded: per category, one query lists the threads unchanged for N days (oldest
// change first, CLOSE_PAGE at a time), and each costs at most one more query (any reply changed
// since). A run looks at CLOSE_SCAN threads at most, shared between the categories, and locks
// CLOSE_MAX at most. What it can't close (a thread with a recent reply, an upcoming event, a lock
// dmart refuses) stays in its category's list, so the run reads past it: each category keeps where
// it stopped, and the next run goes on from there until every category has been read to its end
// (a cycle). The next cycle starts CLOSE_EVERY_MS later, or as soon as a category changes (an
// admin turning auto-close on sees it work within the minute). Nothing happens until "Update
// forum" has added auto-close (the `auto_close_ready` marker).
import { TIERS, isCategoryKey, isShortname, isThreadSchema } from './forum.mjs';

/** The days a category may close threads after (model/autoClose.ts AUTO_CLOSE_DAYS). */
export const AUTO_CLOSE_DAYS = Object.freeze([7, 14, 30, 60, 90, 180, 365]);
/** The marker "Update forum" writes once auto-close is in place (paths.ts AUTO_CLOSE_READY). */
export const AUTO_CLOSE_READY = 'auto_close_ready';
/** Threads locked per run at most (the next run goes on at once). */
export const CLOSE_MAX = 50;
/** Threads looked at per run at most, shared between the categories (one reply query each). */
export const CLOSE_SCAN = 200;
/** Threads read per query. */
export const CLOSE_PAGE = 50;
/** A finished cycle waits this long before the next (a category change starts one sooner). */
export const CLOSE_EVERY_MS = 15 * 60_000;
/** Categories read at most. */
const CATEGORIES_MAX = 1000;
const DAY_MS = 86_400_000;
/** An event without an end counts as happening this long (model/event.ts DEFAULT_LENGTH_MS). */
const EVENT_LENGTH_MS = 60 * 60_000;
/** The end of time for a search bound (year 2999). */
const FAR_MS = 32503679999000;

/** A category's auto-close setting: one of AUTO_CLOSE_DAYS, else null (off). */
export function autoCloseDays(/** @type {unknown} */ v) {
	return typeof v === 'number' && AUTO_CLOSE_DAYS.includes(v) ? v : null;
}

/**
 * Whether a thread's event is not over at `now` (model/event.ts eventStatus is not `ended`): its
 * end, or an hour after its start, is still ahead.
 * @param {any} event @param {number} now
 */
export function eventNotOver(event, now) {
	if (!event || typeof event !== 'object' || typeof event.start !== 'number') return false;
	const until = typeof event.end === 'number' ? event.end : event.start + EVENT_LENGTH_MS;
	return now < until;
}

/**
 * Why a listed thread stays open whatever its replies (no query needed), or null: no thread,
 * pinned, closed already, deleted, an event not over yet.
 * @param {any} rec a query record @param {number} now
 * @returns {'not_thread' | 'pinned' | 'locked' | 'deleted' | 'event' | null}
 */
export function keptOpen(rec, now) {
	const payload = rec?.attributes?.payload;
	const body = payload?.body;
	if (!isThreadSchema(payload?.schema_shortname) || !body || typeof body !== 'object')
		return 'not_thread';
	if (body.pinned === true) return 'pinned';
	if (body.locked === true) return 'locked';
	if (body.deleted === true) return 'deleted';
	if (eventNotOver(body.event, now)) return 'event';
	return null;
}

/** The categories that close threads, by key: [{ key, tier, days }]. @param {any[]} records */
export function autoCloseCategories(records) {
	/** @type {{ key: string, tier: string, days: number }[]} */
	const out = [];
	for (const r of records ?? []) {
		const b = r?.attributes?.payload?.body;
		const days = autoCloseDays(b?.auto_close_days);
		if (!days || !isCategoryKey(r?.shortname) || !TIERS.includes(b?.tier)) continue;
		out.push({ key: r.shortname, tier: b.tier, days });
	}
	return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The moderation log entry an automatic close writes (modlog.ts logBody). */
export function autoCloseLog(
	/** @type {{ tier: string, category: string, shortname: string, owner: string,
	 *   title: unknown, days: number }} */ t
) {
	return {
		action: 'lock',
		member: isShortname(t.owner) ? t.owner : null,
		target: { subpath: `/c/${t.tier}/${t.category}`, shortname: t.shortname },
		title: typeof t.title === 'string' ? t.title.slice(0, 300) : '',
		category: t.category,
		reason: '',
		detail: { auto: true, days: t.days },
		private: t.tier === 'priv'
	};
}

/** The record-level failure inside dmart's 430 envelope, else the top-level error. @param {any} j */
function failure(j) {
	const f = j?.error?.info?.[0]?.failed?.[0];
	if (f) return String(f.error ?? '');
	return String(j?.error?.message ?? j?.http ?? '');
}

/**
 * Auto-close for one forum. `run()` makes one bounded pass (when a cycle is due or under way) and
 * says what it did; `poke()` makes the next run start a cycle (a category changed).
 * @param {{ rest: { query: (q: Record<string, unknown>) => Promise<any>,
 *   request: (type: string, record: Record<string, unknown>) => Promise<any>,
 *   entry: (rt: string, subpath: string, shortname: string) => Promise<any> },
 *   now?: () => number, log?: (msg: string) => void }} o
 */
export function createAutoClose(o) {
	const { rest } = o;
	const now = o.now ?? Date.now;
	const log = o.log ?? (() => {});
	/** Where each category's list is read on from, in the cycle under way. */
	const offsets = new Map();
	/** The categories read to their end in the cycle under way. */
	const done = new Set();
	let inCycle = false;
	let nextCycleAt = 0;
	/** Whether the forum has the moderation log (read once a run, when a lock needs it). */
	let modlogReady = /** @type {boolean | null} */ (null);

	/** The threads of `c` unchanged since `cutoff` and open, oldest change first. */
	async function candidates(
		/** @type {{ key: string, tier: string }} */ c,
		/** @type {number} */ cutoff,
		/** @type {number} */ offset
	) {
		const j = await rest.query({
			subpath: `/c/${c.tier}/${c.key}`,
			exact_subpath: true,
			filter_types: ['content'],
			search: `@updated_at:[0 ${cutoff}] -@payload.body.locked:true -@payload.body.pinned:true -@payload.body.deleted:true`,
			sort_by: 'updated_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			retrieve_total: false,
			limit: CLOSE_PAGE,
			offset
		});
		if (j.status !== 'success') throw new Error(`reading ${c.key}'s threads failed: ${failure(j)}`);
		return /** @type {any[]} */ (j.records ?? []);
	}

	/** Whether a reply in the thread at `path` was written or changed since `cutoff`. */
	async function recentReply(/** @type {string} */ path, /** @type {number} */ cutoff) {
		const j = await rest.query({
			subpath: path,
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: `@updated_at:[${cutoff} ${FAR_MS}]`,
			retrieve_json_payload: false,
			retrieve_total: false,
			limit: 1
		});
		if (j.status !== 'success') throw new Error(`reading ${path}'s replies failed: ${failure(j)}`);
		return (j.records ?? []).length > 0;
	}

	/** Locks one idle thread with the auto mark, then logs it; resolves whether it locked. */
	async function close(
		/** @type {any} */ rec,
		/** @type {{ key: string, tier: string, days: number }} */ c
	) {
		const subpath = `/c/${c.tier}/${c.key}`;
		const r = await rest.request('patch', {
			resource_type: 'content',
			subpath,
			shortname: rec.shortname,
			attributes: {
				payload: {
					content_type: 'json',
					body: { locked: true, closed_reason: 'auto', closed_days: c.days }
				}
			}
		});
		if (r.status !== 'success') {
			log(`closing ${subpath}/${rec.shortname} failed: ${failure(r)}`);
			return false;
		}
		log(`closed ${subpath}/${rec.shortname} (nothing new for ${c.days} days)`);
		try {
			if (modlogReady === null)
				modlogReady = (await rest.entry('content', '/settings', 'modlog_ready')) !== null;
			if (!modlogReady) return true;
			const l = await rest.request('create', {
				resource_type: 'content',
				subpath: '/modlog',
				shortname: 'auto',
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						schema_shortname: 'mod_log',
						body: autoCloseLog({
							tier: c.tier,
							category: c.key,
							shortname: rec.shortname,
							owner: String(rec.attributes?.owner_shortname ?? ''),
							title: rec.attributes?.payload?.body?.title,
							days: c.days
						})
					}
				}
			});
			if (l.status !== 'success')
				log(`logging the close of ${rec.shortname} failed: ${failure(l)}`);
		} catch (e) {
			log(`logging the close of ${rec.shortname} failed: ${String(e)}`);
		}
		return true;
	}

	/**
	 * Reads on in one category's list from `from`, looking at `share` threads at most and stopping
	 * once the run has locked CLOSE_MAX. A thread it keeps open stays in the list, so the next
	 * page (and the next run) starts past it.
	 * @returns {Promise<{ offset: number, end: boolean, looked: number }>}
	 */
	async function category(
		/** @type {{ key: string, tier: string, days: number }} */ c,
		/** @type {number} */ from,
		/** @type {number} */ share,
		/** @type {{ closed: number }} */ counts
	) {
		const cutoff = now() - c.days * DAY_MS;
		let offset = from;
		let looked = 0;
		for (;;) {
			if (looked >= share || counts.closed >= CLOSE_MAX) return { offset, end: false, looked };
			const page = await candidates(c, cutoff, offset);
			let stayed = 0;
			for (const rec of page) {
				if (looked >= share || counts.closed >= CLOSE_MAX)
					return { offset: offset + stayed, end: false, looked };
				looked++;
				try {
					if (!isShortname(rec?.shortname) || keptOpen(rec, now()) !== null) {
						stayed++;
						continue;
					}
					if (await recentReply(`/c/${c.tier}/${c.key}/${rec.shortname}`, cutoff)) {
						stayed++;
						continue;
					}
					if (await close(rec, c)) counts.closed++;
					else stayed++;
				} catch (e) {
					log(`auto-close: ${String(e)}`);
					stayed++;
				}
			}
			offset += stayed;
			if (page.length < CLOSE_PAGE) return { offset: 0, end: true, looked };
		}
	}

	/**
	 * One pass: nothing while no cycle is due; else each category not read to its end in this
	 * cycle gets its share of CLOSE_SCAN, from where it stopped. `more`: it stopped at CLOSE_MAX
	 * with the cycle unfinished (the next run may come at once).
	 * @returns {Promise<{ ran: boolean, closed: number, looked: number, more: boolean }>}
	 */
	async function run() {
		const counts = { closed: 0 };
		let looked = 0;
		if (!inCycle && now() < nextCycleAt) return { ran: false, closed: 0, looked: 0, more: false };
		if ((await rest.entry('content', '/settings', AUTO_CLOSE_READY)) === null) {
			inCycle = false;
			return { ran: false, closed: 0, looked: 0, more: false };
		}
		if (!inCycle) {
			inCycle = true;
			offsets.clear();
			done.clear();
		}
		modlogReady = null;
		const j = await rest.query({
			subpath: '/categories',
			exact_subpath: true,
			filter_types: ['content'],
			retrieve_json_payload: true,
			retrieve_total: false,
			sort_by: 'shortname',
			sort_type: 'ascending',
			limit: CATEGORIES_MAX
		});
		if (j.status !== 'success') throw new Error(`reading the categories failed: ${failure(j)}`);
		const cats = autoCloseCategories(j.records);
		const todo = cats.filter((c) => !done.has(c.key));
		const share = Math.max(1, Math.floor(CLOSE_SCAN / Math.max(1, todo.length)));
		for (const c of todo) {
			if (counts.closed >= CLOSE_MAX) break;
			try {
				const r = await category(c, offsets.get(c.key) ?? 0, share, counts);
				looked += r.looked;
				if (r.end) {
					done.add(c.key);
					offsets.delete(c.key);
				} else offsets.set(c.key, r.offset);
			} catch (e) {
				// its list can't be read now: left for the next cycle, never in the others' way
				log(`auto-close: ${String(e)}`);
				done.add(c.key);
				offsets.delete(c.key);
			}
		}
		const more = cats.some((c) => !done.has(c.key));
		if (!more) {
			inCycle = false;
			nextCycleAt = now() + CLOSE_EVERY_MS;
		}
		return { ran: true, closed: counts.closed, looked, more: more && counts.closed >= CLOSE_MAX };
	}

	return {
		run,
		/** A category changed: the next run starts a cycle (one under way goes on). */
		poke() {
			nextCycleAt = 0;
		}
	};
}
