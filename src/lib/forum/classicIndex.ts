import { query } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import type { ForumNumbers, LastPost } from '$lib/layouts/classic/rollup';
import { parseDmartDate, toThread } from '$lib/model/mappers';
import { isShortname, parsePostSubpath, threadKey } from '$lib/model/paths';
import type { Thread } from '$lib/model/types';
import { COUNTS_MAX_AGE_MS } from './lists';
import { replyAuthors } from './replyAuthors';
import { stamp } from './stamp';
import { NOT_DELETED, THREAD_ONLY, statsByScope } from './threads';

/*
 * Classic's board numbers (spec §6.6): per category, its live threads, their live replies and
 * its last post. Aggregations and lookups only, six queries per scope (Access.scopes) however
 * many categories, threads and replies it holds:
 *   1. live threads grouped by category folder: count and newest;
 *   2. deleted threads grouped by category folder: their names (their replies don't count);
 *   3. live replies grouped by thread: count and newest, in one aggregation of at most
 *      REPLY_GROUPS_MAX rows;
 * then, once each category's last post is known by its time,
 *   4. the threads they are in (by name) or are (by time): titles and starters;
 *   5. the last replies (by time): their authors;
 *   6. those threads' reply counts, deleted replies included (statsByScope), for isNewToYou.
 * Fixed up to about 100 categories with posts per scope: statsByScope sends one query per 100
 * threads (STATS_CHUNK), and the `@subpath:` lists of 4 to 6 grow with the categories.
 * The numbers are not rolled up: rollUp adds a parent's sub-forums in.
 */

/** The board numbers are as fresh as the other counts. */
export const FORUM_NUMBERS_MAX_AGE_MS = COUNTS_MAX_AGE_MS;

/** Rows per thread aggregation: more categories than a tier holds. */
const GROUPS_MAX = 1000;
/**
 * Threads with replies one scope's reply aggregation reads, in one query. dmart can't order an
 * aggregation of entries (it drops the sort_by), so it is never paged: an offset over unordered
 * groups could overlap or skip them. dmart's default MAX_QUERY_LIMIT; a deployment that lowers
 * MAX_QUERY_LIMIT lowers this cap silently (dmart clamps the limit). A full answer may be cut
 * (logged): reply numbers come out too low and a last post may be older than the real one.
 */
const REPLY_GROUPS_MAX = 10_000;

const LIVE_THREAD = `${THREAD_ONLY} ${NOT_DELETED}`;

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

type Row = Record<string, unknown>;
/** An aggregation's rows (each with its group's subpath, with a leading slash). */
const rowsOf = (records: ResponseRecord[]): (Row & { subpath: string })[] =>
	records
		.map((r) => (r.attributes ?? {}) as Row)
		.filter((a): a is Row & { subpath: string } => typeof a.subpath === 'string')
		.map((a) => ({ ...a, subpath: slash(a.subpath) }));

/** A group's count and newest post. */
interface Group {
	n: number;
	last: string;
}

/** dmart's `tolist`: a comma-separated string or a list. */
function listOf(v: unknown): string[] {
	const xs = typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v.map(String) : [];
	return xs.map((x) => x.trim()).filter(Boolean);
}

function groupOf(a: Row): Group | null {
	const n = Number(a.n);
	const last = stamp(a.last);
	return Number.isFinite(n) && n > 0 && last ? { n, last } : null;
}

// dmart can't ORDER an aggregation of entries by its group or an alias (it drops the sort_by the
// client sends), so the rows of these come in no set order.
const COUNT_AND_NEWEST = {
	group_by: ['subpath'],
	reducers: [
		{ reducer_name: 'count', alias: 'n' },
		{ reducer_name: 'max', args: ['created_at'], alias: 'last' }
	]
};

/** 1. Live threads per category folder. */
async function threadGroups(scope: string): Promise<Map<string, Group>> {
	const { records } = await query({
		type: 'aggregation',
		subpath: scope,
		filter_types: ['content'],
		search: LIVE_THREAD,
		aggregation_data: COUNT_AND_NEWEST,
		limit: GROUPS_MAX
	});
	const out = new Map<string, Group>();
	for (const a of rowsOf(records)) {
		const at = parsePostSubpath(a.subpath);
		const g = groupOf(a);
		if (at && at.thread === null && g) out.set(a.subpath, g);
	}
	return out;
}

/** 2. The paths of the scope's deleted threads. */
async function deletedThreads(scope: string): Promise<Set<string>> {
	const { records } = await query({
		type: 'aggregation',
		subpath: scope,
		filter_types: ['content'],
		search: `${THREAD_ONLY} @payload.body.deleted:true`,
		aggregation_data: {
			group_by: ['subpath'],
			reducers: [{ reducer_name: 'tolist', args: ['shortname'], alias: 'names' }]
		},
		limit: GROUPS_MAX
	});
	const out = new Set<string>();
	for (const a of rowsOf(records))
		for (const name of listOf(a.names)) out.add(`${a.subpath}/${name}`);
	return out;
}

/** 3. Live replies per thread path, in one aggregation (see REPLY_GROUPS_MAX). */
async function replyGroups(scope: string): Promise<Map<string, Group>> {
	const { records } = await query({
		type: 'aggregation',
		subpath: scope,
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		search: NOT_DELETED,
		aggregation_data: COUNT_AND_NEWEST,
		limit: REPLY_GROUPS_MAX
	});
	if (records.length >= REPLY_GROUPS_MAX)
		console.warn('montada: forum numbers may be cut at', REPLY_GROUPS_MAX, 'threads with replies');
	const out = new Map<string, Group>();
	for (const a of rowsOf(records)) {
		const g = groupOf(a);
		if (g && parsePostSubpath(a.subpath)?.thread) out.set(a.subpath, g);
	}
	return out;
}

/** A category of one scope before its last post is looked up. */
interface Tally {
	threads: number;
	replies: number;
	/** When its newest live thread was posted. */
	threadAt: string;
	/** Its newest live reply on a live thread: the thread's path, and when. */
	reply: { path: string; at: string } | null;
}

function tally(
	threads: Map<string, Group>,
	gone: Set<string>,
	replies: Map<string, Group>
): Map<string, Tally> {
	const out = new Map<string, Tally>();
	for (const [folder, g] of threads)
		out.set(folder, { threads: g.n, replies: 0, threadAt: g.last, reply: null });
	for (const [path, g] of replies) {
		// a category without live threads has no entry: its replies are on deleted threads
		const t = out.get(parentOf(path));
		if (!t || gone.has(path)) continue;
		t.replies += g.n;
		if (!t.reply || g.last > t.reply.at) t.reply = { path, at: g.last };
	}
	return out;
}

type Replied = Tally & { reply: { path: string; at: string } };
/** The newest reply is the last post (a reply can't be older than its thread: it wins a tie). */
const replyWins = (t: Tally): t is Replied => !!t.reply && t.reply.at >= t.threadAt;

/**
 * 4. The threads of the categories whose last post is a reply, by name, and every category's
 * newest thread, by time (the last post when no reply is newer, and the fallback when the
 * replied thread can't be read): one search.
 */
async function lastThreads(scope: string, tallies: Map<string, Tally>): Promise<ResponseRecord[]> {
	const won = [...tallies.values()].filter(replyWins);
	const names = [...new Set(won.map((t) => nameOf(t.reply.path)))].filter(isShortname);
	const times = [...new Set([...tallies.values()].map((t) => t.threadAt))];
	const which = names.length
		? `(@shortname:${names.join('|')} or @created_at:${times.join('|')})`
		: `@created_at:${times.join('|')}`;
	const { records } = await query({
		subpath: scope,
		filter_types: ['content'],
		search: `${LIVE_THREAD} @subpath:${[...tallies.keys()].join('|')} ${which}`,
		retrieve_json_payload: true,
		// a namesake, or a thread posted in the same microsecond, comes back too (and is dropped)
		limit: (names.length + times.length) * 2
	});
	return records;
}

/** 5. The last replies' authors, by their threads' paths and their times (see replyAuthors). */
async function lastReplies(
	scope: string,
	tallies: Map<string, Tally>
): Promise<Map<string, string>> {
	const won = [...tallies.values()].filter(replyWins);
	return replyAuthors(
		scope,
		won.map((t) => t.reply),
		true
	);
}

const attr = (r: ResponseRecord, k: string): unknown => (r.attributes as Row | undefined)?.[k];
const threadPath = (t: Thread) => `${t.ref.subpath}/${t.shortname}`;

/** A category's last post, before its thread's reply count is known. */
interface Pick {
	thread: Thread;
	author: string;
	at: string;
}

/**
 * Each category's last post: its newest live reply (the thread found by name, the author on the
 * reply's record), else its newest thread (found by time, by its starter).
 */
function pick(
	tallies: Map<string, Tally>,
	threadRecs: ResponseRecord[],
	authors: Map<string, string> // '<thread path> <stamp>'
): Map<string, Pick> {
	const byPath = new Map<string, Thread>();
	const byTime = new Map<string, Thread>(); // '<folder> <stamp>'
	for (const r of threadRecs) {
		const t = toThread(r);
		if (t.body.deleted) continue;
		byPath.set(threadPath(t), t);
		const at = stamp(attr(r, 'created_at'));
		if (at) byTime.set(`${t.ref.subpath} ${at}`, t);
	}
	const out = new Map<string, Pick>();
	for (const [folder, t] of tallies) {
		if (replyWins(t)) {
			const thread = byPath.get(t.reply.path);
			const author = authors.get(`${t.reply.path} ${t.reply.at}`);
			if (thread && author) {
				out.set(folder, { thread, author, at: t.reply.at });
				continue;
			}
		}
		const newest = byTime.get(`${folder} ${t.threadAt}`);
		if (newest) out.set(folder, { thread: newest, author: newest.owner, at: t.threadAt });
	}
	return out;
}

/** One scope's numbers, keyed by category key. */
async function inScope(scope: string): Promise<Map<string, ForumNumbers>> {
	const [threads, gone, replies] = await Promise.all([
		threadGroups(scope),
		deletedThreads(scope),
		replyGroups(scope)
	]);
	const tallies = tally(threads, gone, replies);
	const out = new Map<string, ForumNumbers>();
	if (!tallies.size) return out;
	const [threadRecs, authors] = await Promise.all([
		lastThreads(scope, tallies),
		lastReplies(scope, tallies)
	]);
	const picks = pick(tallies, threadRecs, authors);
	const chosen = new Map([...picks.values()].map((p) => [threadPath(p.thread), p.thread]));
	// 6. as the thread page and Default's lists count them
	const stats = chosen.size ? await statsByScope([scope], [...chosen.values()]) : new Map();
	for (const [folder, t] of tallies) {
		const key = parsePostSubpath(folder)?.category;
		if (!key) continue;
		const p = picks.get(folder);
		const last: LastPost | null = p
			? {
					thread: p.thread.ref,
					threadKey: p.thread.uuid ? threadKey(p.thread) : null,
					title: p.thread.body.title,
					author: p.author,
					at: parseDmartDate(p.at),
					threadReplies: stats.get(threadPath(p.thread))?.replies ?? 0
				}
			: null;
		out.set(key, { threads: t.threads, replies: t.replies, last });
	}
	return out;
}

const later = (a: LastPost | null, b: LastPost | null): LastPost | null =>
	!a ? b : !b ? a : b.at.getTime() > a.at.getTime() ? b : a;

/**
 * Per category key, its live threads, their live replies and its last post, over the scopes
 * (Access.scopes). Scopes never overlap, but a category part-way through a tier move has threads
 * in two tiers' folders: those numbers add up. A category without live threads has no entry.
 */
export async function forumNumbers(scopes: readonly string[]): Promise<Map<string, ForumNumbers>> {
	const maps = await Promise.all(scopes.map(inScope));
	const out = new Map<string, ForumNumbers>();
	for (const m of maps) {
		for (const [key, n] of m) {
			const had = out.get(key);
			out.set(
				key,
				had
					? {
							threads: had.threads + n.threads,
							replies: had.replies + n.replies,
							last: later(had.last, n.last)
						}
					: n
			);
		}
	}
	return out;
}
