// Dashboard numbers, all from dmart `counters` (no stored counters, spec §7) plus one
// aggregation for the top categories; the weekly series counts trimmed rows instead, with the
// counters as its fallback. Staff count across every tier at `/c` (verified live: an admin's
// counters there equal the sum of the five tier folders).
import { getConfig } from '$lib/config';
import { DmartError, query, type Q } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { SUB, parsePostSubpath } from '$lib/model/paths';

export interface WeeklyPoint {
	week: Date;
	threads: number;
	replies: number;
	members: number;
}

type Count = Omit<Q, 'type'>;
type Opts = { space?: string };

const MGMT: Opts = { space: 'management' };
/** Every thread, whatever its post type (thread_<key> schemas, current or retired). */
const THREAD_SEARCH = '@payload.schema_shortname:thread_*';
const BATCH = 6; // concurrent requests for the weekly series

const threadsQ = (): Count => ({
	subpath: SUB.c,
	filter_types: ['content'],
	search: THREAD_SEARCH
});
const repliesQ = (): Count => ({
	subpath: SUB.c,
	filter_types: ['content'],
	filter_schema_names: ['reply']
});
const membersQ = (): Count => ({
	subpath: '/users',
	filter_types: ['user'],
	search: `@roles:${getConfig().space}_member`
});
const openReportsQ = (): Count => ({
	subpath: SUB.reports,
	filter_types: ['content'],
	filter_schema_names: ['report'],
	search: '-@payload.body.status:resolved'
});

async function count(q: Count, opts?: Opts): Promise<number> {
	const { total } = await query({ ...q, type: 'counters' }, opts);
	return Math.max(0, total);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * A wall-clock timestamp in the browser's zone, the shape dmart stores created_at in (its host's
 * zone). The weekly series compares these with created_at on purpose: it buckets rows in the
 * browser and dmart never says its zone, so its weeks are exact only when the browser and the
 * host share a zone and otherwise shift by their offset (hours, on 7-day buckets). Windows that
 * must be exact use `dateRange` instead.
 */
export function dmartDate(d: Date): string {
	return (
		`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
		`T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
	);
}

function shiftDays(d: Date, days: number): Date {
	const x = new Date(d.getTime());
	x.setDate(x.getDate() + days);
	return x;
}

/** n consecutive 7-day windows ending at now, oldest first (each `to` is the next `from`). */
export function weekBuckets(now: Date, n: number): { from: Date; to: Date }[] {
	const out: { from: Date; to: Date }[] = [];
	for (let i = n; i > 0; i--) {
		out.push({ from: shiftDays(now, -7 * i), to: shiftDays(now, -7 * (i - 1)) });
	}
	return out;
}

/** from/to of a window; dmart's bounds are inclusive, so `to` stops just short of the next window. */
function within(b: { from: Date; to: Date }): Pick<Q, 'from_date' | 'to_date'> {
	return { from_date: dmartDate(b.from), to_date: dmartDate(new Date(b.to.getTime() - 1)) };
}

/**
 * Runs the tasks at most `size` at a time, keeping their order in the result. After a failure
 * the tasks not started yet are dropped: the whole result is rejected anyway.
 */
async function inBatches<T>(tasks: (() => Promise<T>)[], size: number): Promise<T[]> {
	const out = new Array<T>(tasks.length);
	let next = 0;
	let failed = false;
	const worker = async () => {
		while (!failed && next < tasks.length) {
			const i = next++;
			try {
				out[i] = await tasks[i]();
			} catch (e) {
				failed = true;
				throw e;
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
	return out;
}

export async function totals(): Promise<{
	members: number;
	threads: number;
	replies: number;
}> {
	const [members, threads, replies] = await Promise.all([
		count(membersQ(), MGMT),
		count(threadsQ()),
		count(repliesQ())
	]);
	return { members, threads, replies };
}

/** Reports not resolved yet (apart from totals(): the dashboard keeps this one live). */
export async function openReports(): Promise<number> {
	return count(openReportsQ());
}

/**
 * Replies created in the last `days` days up to `now` (the follow-alert tile's window), bounded
 * by absolute instants so the dmart host's time zone doesn't shift it.
 */
export async function recentReplies(days: number, now: Date = new Date()): Promise<number> {
	return count({ ...repliesQ(), search: dateRange('created_at', shiftDays(now, -days), now) });
}

/** The trimmed row dmart builds for each record of a series read (a `jq_filter`). */
export const SERIES_JQ = '{shortname, subpath, created_at: .attributes.created_at}';
/** Rows asked for per series read. */
const SERIES_PAGE = 1000;
/** Pages a series may take; a busier window is counted week by week instead. */
const SERIES_MAX_PAGES = 5;

type Bucket = { from: Date; to: Date };

const WALL = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))?$/;

/**
 * A wall-clock timestamp (dmart's created_at, or a dmartDate bound) as a number that orders the
 * way dmart compares them: no time zone is applied, so a daylight-saving change does not move a
 * row across a bound. Beyond milliseconds is dropped. NaN when `s` is not one.
 */
function wallClock(s: unknown): number {
	const m = typeof s === 'string' ? WALL.exec(s) : null;
	if (!m) return NaN;
	const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
	return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms);
}

/**
 * How many of `q`'s records each bucket holds, from one trimmed search over the whole window
 * (paged by offset, each page at the offset the rows so far reach) bucketed here as the
 * counters do: from inclusive, to exclusive, on dmart's wall clock. Null when the counters must
 * decide instead: more than SERIES_MAX_PAGES pages, a row without a date, or rows that are not
 * the total dmart counted (a race with a write, or a dmart that lists other rows than it counts).
 */
async function trimmedSeries(q: Count, buckets: Bucket[], opts?: Opts): Promise<number[] | null> {
	const window = within({ from: buckets[0].from, to: buckets[buckets.length - 1].to });
	const bounds = buckets.map((b) => ({
		from: wallClock(dmartDate(b.from)),
		to: wallClock(dmartDate(b.to))
	}));
	const out = buckets.map(() => 0);
	const seen = new Set<string>();
	let offset = 0;
	let total = 0;
	for (let page = 0; ; page++) {
		if (page === SERIES_MAX_PAGES) return null;
		const res = await query(
			{
				...q,
				...window,
				type: 'search',
				sort_by: 'created_at',
				sort_type: 'ascending',
				retrieve_json_payload: false,
				retrieve_total: page === 0,
				limit: SERIES_PAGE,
				offset,
				jq_filter: SERIES_JQ
			},
			opts
		);
		if (page === 0) {
			total = res.total;
			if (total > SERIES_MAX_PAGES * SERIES_PAGE) return null;
		}
		let added = 0;
		for (const raw of res.records as unknown[]) {
			const r = (raw ?? {}) as Record<string, unknown>;
			const a = (r.attributes ?? r) as Record<string, unknown>;
			const at = wallClock(a.created_at);
			const i = bounds.findIndex((b) => b.from <= at && at < b.to);
			if (i < 0) return null;
			const id = `${String(r.subpath)}/${String(r.shortname)}`;
			if (seen.has(id)) continue;
			seen.add(id);
			out[i]++;
			added++;
		}
		offset += res.records.length;
		if (res.records.length === 0 || added === 0) break;
		if (offset >= total && res.records.length < SERIES_PAGE) break;
	}
	return seen.size === total ? out : null;
}

/** trimmedSeries, or null when it can't decide or dmart refused it (no jq on the server). */
async function trySeries(q: Count, buckets: Bucket[], opts?: Opts): Promise<number[] | null> {
	try {
		return await trimmedSeries(q, buckets, opts);
	} catch (e) {
		// an expired session fails the counters the same way
		if (e instanceof DmartError && e.type === 'jwtauth') throw e;
		return null;
	}
}

/**
 * New threads, replies and members per week, oldest week first (`week` is its start). Each
 * series is one trimmed search over the whole window (trimmedSeries); a series it can't decide
 * is counted week by week with `counters` queries, BATCH at a time.
 */
export async function weeklySeries(weeks = 12): Promise<WeeklyPoint[]> {
	const buckets = weekBuckets(new Date(), weeks);
	if (!buckets.length) return [];
	const series: { q: Count; opts?: Opts }[] = [
		{ q: threadsQ() },
		{ q: repliesQ() },
		{ q: membersQ(), opts: MGMT }
	];
	const n = await Promise.all(series.map((s) => trySeries(s.q, buckets, s.opts)));
	const counted = series.flatMap((s, k) => (n[k] ? [] : [k]));
	if (counted.length) {
		const tasks = buckets.flatMap((b) =>
			counted.map((k) => () => count({ ...series[k].q, ...within(b) }, series[k].opts))
		);
		const c = await inBatches(tasks, BATCH);
		counted.forEach((k, j) => {
			n[k] = buckets.map((_, i) => c[counted.length * i + j]);
		});
	}
	const [threads, replies, members] = n as number[][];
	return buckets.map((b, i) => ({
		week: b.from,
		threads: threads[i],
		replies: replies[i],
		members: members[i]
	}));
}

/** Categories by thread count (one aggregation grouped by category subpath). */
export async function topCategories(limit = 5): Promise<{ category: string; threads: number }[]> {
	const { records } = await query({
		type: 'aggregation',
		...threadsQ(),
		limit: 1000,
		// tsdmart fills in sort_by: created_at, which a GROUP BY can't order by (dmart answers
		// a db error, verified live); the grouped column can.
		sort_by: 'subpath',
		sort_type: 'ascending',
		aggregation_data: {
			group_by: ['subpath'],
			reducers: [{ reducer_name: 'count', alias: 'n' }]
		}
	});
	// A category moving between tiers can briefly have threads in both: add them up.
	const by = new Map<string, number>();
	for (const r of records) {
		const a = (r.attributes ?? {}) as { subpath?: unknown; n?: unknown };
		const loc = parsePostSubpath(String(a.subpath ?? ''));
		const n = Number(a.n);
		if (!loc || loc.thread !== null || !Number.isFinite(n)) continue;
		by.set(loc.category, (by.get(loc.category) ?? 0) + n);
	}
	return [...by]
		.map(([category, threads]) => ({ category, threads }))
		.sort((a, b) => b.threads - a.threads || a.category.localeCompare(b.category))
		.slice(0, limit);
}
