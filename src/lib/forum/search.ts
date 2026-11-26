import { query } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { excerpt } from '$lib/markdown';
import { toReply, toThread } from '$lib/model/mappers';
import { threadSchemaName } from '$lib/model/names';
import { parsePostSubpath, repliesSubpath, threadUrl } from '$lib/model/paths';
import type { PostRef, Thread } from '$lib/model/types';
import { unmutedScopes, withMuteClauses, type ListMutes } from './mutes';
import { filterSearch, hasFilters, type SearchFilters } from './searchFilters';
import { NOT_DELETED, threadsByRef } from './threads';

export interface SearchHit {
	kind: 'thread' | 'reply';
	thread: PostRef;
	category: string;
	title: string;
	snippet: string;
	owner: string;
	createdAt: Date;
	/** The reply's shortname on a reply hit, null on a thread hit. */
	reply: string | null;
}

/** One page of search hits, with the threads the search read on the way (by thread path). */
export interface SearchPage {
	hits: SearchHit[];
	/** The thread of each hit it could read ('/c/<tier>/<cat>/<thread>'): no need to read them again. */
	threads: Map<string, Thread>;
}

/** Where a hit opens: the thread, plus the reply's anchor for a reply hit. */
export function hitUrl(h: SearchHit): string {
	const url = threadUrl({ category: h.category, shortname: h.thread.shortname });
	return h.reply === null ? url : `${url}#${encodeURIComponent(h.reply)}`;
}

export const SEARCH_PAGE = 20;
const SNIPPET = 200;

/**
 * The visitor's words with dmart search syntax removed (`@field:`, groups, `or`, `|`, quotes,
 * leading `-`), so typed text is always plain smart-text words.
 */
export function cleanSearchText(text: string): string {
	return text
		.replace(/[@()|:"*\\]/g, ' ')
		.split(/\s+/)
		.map((w) => w.replace(/^-+/, ''))
		.filter((w) => w !== '' && !/^(or|and)$/i.test(w))
		.join(' ');
}

/** A hit is a reply or a thread; a record with no schema or another schema is junk. */
const isHit = (schema: string) => schema === 'reply' || schema.startsWith('thread_');

const schemaOf = (rec: ResponseRecord): string =>
	(rec.attributes as { payload?: { schema_shortname?: string } } | undefined)?.payload
		?.schema_shortname ?? '';

/**
 * Smart-text search over the posts of every scope in `scopes` (Access.scopes; one query per
 * scope, merged by newest first). A search narrowed to one category passes that category's
 * folder as the only scope; `postType` keeps threads of that type only. Reply hits carry their
 * thread's title, read with their threads (one query per scope); the page keeps every thread it
 * read. Only the hits of the page are excerpted.
 *
 * `filters` (author, tag, date, solved; see searchFilters) narrow the search; with filters the
 * text may be empty. `qaSchemas` are the Q&A thread schemas a solved filter reads, `now` the
 * moment a date filter counts back from. `mutes` leaves out the ignored members' posts and the
 * muted categories (their scopes are not read).
 */
export async function searchPosts(
	text: string,
	o: {
		scopes: readonly string[];
		postType?: string;
		offset?: number;
		limit?: number;
		filters?: SearchFilters;
		qaSchemas?: readonly string[];
		now?: Date;
		mutes?: ListMutes;
	}
): Promise<SearchPage> {
	const threads = new Map<string, Thread>();
	const words = cleanSearchText(text);
	const filters = o.filters ?? {};
	if (!words && !hasFilters(filters)) return { hits: [], threads };
	const scopes = o.mutes ? unmutedScopes(o.mutes, o.scopes) : o.scopes;
	if (!scopes.length) return { hits: [], threads };
	const hitsOnly = filterSearch(filters, {
		now: o.now ?? new Date(),
		qaSchemas: o.qaSchemas ?? []
	});
	if (hitsOnly === null) return { hits: [], threads };
	const found = `${words} ${hitsOnly} ${NOT_DELETED}`.trim();
	const search = o.mutes ? withMuteClauses(found, o.mutes) : found;
	const offset = Math.max(0, o.offset ?? 0);
	const limit = o.limit ?? SEARCH_PAGE;
	// Merging pages across scopes: take the first offset+limit of each, merge, then slice.
	const want = offset + limit;
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				subpath,
				filter_types: ['content'],
				...(o.postType ? { filter_schema_names: [threadSchemaName(o.postType)] } : {}),
				search,
				retrieve_json_payload: true,
				sort_by: 'created_at',
				sort_type: 'descending',
				limit: want,
				offset: 0
			})
		)
	);
	// The snippet is the costly part (Markdown to text): only the page's hits get one.
	const page = pages
		.flatMap((p) => p.records)
		.filter((rec) => isHit(schemaOf(rec)))
		.map((rec): { hit: SearchHit; body: string; thread: Thread | null } => {
			if (schemaOf(rec) === 'reply') {
				const r = toReply(rec);
				const hit: SearchHit = {
					kind: 'reply',
					thread: r.thread,
					category: parsePostSubpath(r.thread.subpath)?.category ?? '',
					title: '',
					snippet: '',
					owner: r.owner,
					createdAt: r.createdAt,
					reply: r.shortname
				};
				return { hit, body: r.body.body, thread: null };
			}
			const t = toThread(rec);
			const hit: SearchHit = {
				kind: 'thread',
				thread: t.ref,
				category: t.category,
				title: t.body.title,
				snippet: '',
				owner: t.owner,
				createdAt: t.createdAt,
				reply: null
			};
			return { hit, body: t.body.body, thread: t };
		})
		.sort((a, b) => b.hit.createdAt.getTime() - a.hit.createdAt.getTime())
		.slice(offset, offset + limit);
	const hits = page.map(({ hit, body, thread }) => {
		hit.snippet = excerpt(body, SNIPPET);
		if (thread) threads.set(repliesSubpath(thread.ref), thread);
		return hit;
	});

	const untitled = hits
		.filter((x) => x.kind === 'reply' && !threads.has(repliesSubpath(x.thread)))
		.map((x) => x.thread);
	if (untitled.length) {
		for (const t of await threadsByRef(untitled, scopes)) threads.set(repliesSubpath(t.ref), t);
	}
	for (const x of hits)
		if (x.kind === 'reply') x.title = threads.get(repliesSubpath(x.thread))?.body.title ?? '';
	return { hits, threads };
}
