import { DmartError, getEntry, query } from '$lib/dmart/client';
import { toIndexedReply, toReply } from '$lib/model/mappers';
import { isShortname, repliesSubpath } from '$lib/model/paths';
import { DEFAULT_REPLIES_PER_PAGE, repliesPerPage } from '$lib/model/seo';
import type { IndexedReply, PostRef, Reply, Thread } from '$lib/model/types';
import { entryRecord } from './threads';

/** Default top-level replies per page (when settings don't override it: 10 | 25 | 50). */
export const REPLIES_PAGE = DEFAULT_REPLIES_PER_PAGE;

export { repliesPerPage };

/** The reply index is read this many replies per request. */
export const REPLY_INDEX_PAGE = 1000;

/** The trimmed row dmart builds for each reply of the index (a `jq_filter`). */
export const REPLY_INDEX_JQ =
	'{shortname, owner: .attributes.owner_shortname, created_at: .attributes.created_at, parent: .attributes.payload.body.parent, deleted: .attributes.payload.body.deleted}';

/** How long a refusal of the jq filter is remembered: meanwhile index reads go without it. */
export const JQ_REFUSAL_MS = 10 * 60_000;

/** dmart's JQ_ERROR: here, no `jq` on the server (the filter itself is fixed and valid). */
const JQ_ERROR = 121;

/** Until when index reads skip the jq filter (`Date.now()` ms; 0: they send it). */
let jqOffUntil = 0;

/** Forgets a remembered jq refusal: the next index read tries the filter again. */
export function forgetJqRefusal(): void {
	jqOffUntil = 0;
}

const indexQuery = (thread: PostRef, offset: number) => ({
	subpath: repliesSubpath(thread),
	exact_subpath: true,
	filter_types: ['content'],
	filter_schema_names: ['reply'],
	retrieve_json_payload: true,
	sort_by: 'created_at',
	sort_type: 'ascending' as const,
	limit: REPLY_INDEX_PAGE,
	offset
});

/**
 * Runs an index query. When dmart refuses the jq filter (no `jq` on the server: 503 or JQ_ERROR,
 * or any error but an expired session) it is sent once more without it and read from the full
 * records: a bigger response, the same rows. A JQ_ERROR is remembered for JQ_REFUSAL_MS,
 * so meanwhile the reads go without the filter at once instead of being refused first; any other
 * error is retried once, as before, and the next read tries the filter again.
 */
async function indexRows(
	q: ReturnType<typeof indexQuery> & { search?: string; retrieve_total?: boolean }
): Promise<{ rows: IndexedReply[]; total: number; count: number }> {
	let res: Awaited<ReturnType<typeof query>> | null = null;
	if (Date.now() >= jqOffUntil) {
		try {
			res = await query({ ...q, jq_filter: REPLY_INDEX_JQ });
		} catch (e) {
			if (!(e instanceof DmartError) || e.type === 'jwtauth') throw e;
			// only dmart's own "no jq here": a 503 can be a restart or a proxy, not the filter
			if (e.code === JQ_ERROR) jqOffUntil = Date.now() + JQ_REFUSAL_MS;
		}
	}
	res ??= await query(q);
	const rows = res.records.map(toIndexedReply).filter((x): x is IndexedReply => x !== null);
	return { rows, total: res.total, count: res.records.length };
}

const indexPage = (thread: PostRef, offset: number) =>
	indexRows({ ...indexQuery(thread, offset), ...(offset === 0 ? { retrieve_total: true } : {}) });

/**
 * The direct members of `host`'s conversation (replies whose parent is `host`) in the thread at
 * `thread` (its ref), in light form. Rejects a `host` that is not a shortname before it reaches a
 * search string.
 */
export async function conversationRows(thread: PostRef, host: string): Promise<IndexedReply[]> {
	if (!isShortname(host)) throw new Error('Not a reply of this thread');
	return (await indexRows({ ...indexQuery(thread, 0), search: `@payload.body.parent:${host}` }))
		.rows;
}

/**
 * Every reply of the thread at `thread` (its ref: known from the URL, so this can start before
 * the thread is read) in light form, oldest first, each once. One request covers up to 1,000
 * replies. Pages follow one another, each at the offset the rows so far reach, so a dmart that
 * returns fewer rows per page loses none: they go on while the first page's total isn't reached
 * or a page came back full (the client reports a missing total as the page's length), and stop
 * on an empty page or one that brings no new reply. A reply on both sides of a page boundary (a
 * `created_at` tie sorted differently) is kept where it came first.
 */
export async function listReplyIndex(thread: PostRef): Promise<IndexedReply[]> {
	const out: IndexedReply[] = [];
	const names = new Set<string>();
	let offset = 0;
	let total = 0;
	for (;;) {
		const page = await indexPage(thread, offset);
		if (offset === 0) total = page.total;
		let added = 0;
		for (const x of page.rows) {
			if (names.has(x.shortname)) continue;
			names.add(x.shortname);
			out.push(x);
			added++;
		}
		offset += page.count;
		if (page.count === 0 || (added === 0 && page.rows.length > 0)) break;
		if (offset >= total && page.count < REPLY_INDEX_PAGE) break;
	}
	return out;
}

/** The dmart search for the main list: top-level replies, plus the orphans (by name) shown there. */
export function mainRepliesSearch(adopt: readonly string[]): string {
	const names = adopt.filter(isShortname);
	return '@payload.body.parent:null' + (names.length ? ' or @shortname:' + names.join('|') : '');
}

/**
 * The replies of the thread at `thread` (its ref; entries directly at its subpath), oldest first.
 * With `main` only the main list: top-level replies and the orphans named in `adopt`.
 */
export async function listReplies(
	thread: PostRef,
	o: { offset?: number; limit?: number; main?: { adopt: readonly string[] } } = {}
): Promise<{ items: Reply[]; total: number }> {
	const { records, total } = await query({
		subpath: repliesSubpath(thread),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		retrieve_json_payload: true,
		retrieve_total: true,
		sort_by: 'created_at',
		sort_type: 'ascending',
		limit: o.limit ?? REPLIES_PAGE,
		offset: o.offset ?? 0,
		...(o.main ? { search: mainRepliesSearch(o.main.adopt) } : {})
	});
	return { items: records.map(toReply), total };
}

/**
 * The replies of the thread at `thread` (its ref) named in `names`, oldest first, in one query
 * (none for no names).
 */
export async function repliesByName(thread: PostRef, names: readonly string[]): Promise<Reply[]> {
	if (names.length === 0) return [];
	const { records } = await query({
		subpath: repliesSubpath(thread),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		filter_shortnames: [...names],
		retrieve_json_payload: true,
		sort_by: 'created_at',
		sort_type: 'ascending',
		limit: names.length,
		offset: 0
	});
	return records.map(toReply);
}

/** One reply of `thread` (e.g. its accepted answer), or null when it is gone. */
export async function getReply(thread: Thread, shortname: string): Promise<Reply | null> {
	const subpath = repliesSubpath(thread.ref);
	const e = await getEntry('content', subpath, shortname);
	return e ? toReply(entryRecord(e, subpath)) : null;
}
