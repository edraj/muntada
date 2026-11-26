import { query } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { isShortname } from '$lib/model/paths';
import { LIVE_POST } from './postCounts';

/*
 * Top contributors this month: members ranked by their live threads plus live replies since the
 * 1st (UTC), counted only in the reader's scopes, so a post the reader can't read never counts.
 */

/**
 * Authors asked per page. dmart can't order groups by their count (a reducer alias isn't a sortable
 * column), so every author of the month is read, a page at a time by name, and ranked here.
 */
export const TOP_PAGE = 1000;

/**
 * Pages read per scope at most: beyond TOP_PAGE × TOP_MAX_PAGES (10 000) authors in one scope in a
 * month, the rest of that scope is left out, so the counts are lower bounds.
 */
export const TOP_MAX_PAGES = 10;

/** Contributors shown. */
export const TOP_SHOWN = 10;

/** A member and how many posts they made this month. */
export interface Contributor {
	user: string;
	posts: number;
}

/** The 1st of `now`'s month, 00:00 UTC. */
export function monthStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** One aggregation row as dmart returned it: an author and their post count. */
type Count = { owner: unknown; n: unknown };

/**
 * The counts of every scope (`pages`, one list per scope) summed per owner, the `top` biggest
 * first, ties by name. An owner that isn't a username or a count that isn't a number is left out.
 */
export function mergeCounts(pages: Count[][], top: number): Contributor[] {
	const sums = new Map<string, number>();
	for (const page of pages) {
		for (const { owner, n } of page) {
			const count = Number(n);
			if (typeof owner !== 'string' || !isShortname(owner) || !Number.isFinite(count)) continue;
			sums.set(owner, (sums.get(owner) ?? 0) + count);
		}
	}
	return [...sums]
		.map(([user, posts]) => ({ user, posts }))
		.sort((a, b) => b.posts - a.posts || (a.user < b.user ? -1 : a.user > b.user ? 1 : 0))
		.slice(0, top);
}

/**
 * Every author's live post count in one scope since `since`, TOP_PAGE authors per aggregation.
 * The pages are ordered by the group key (the author), so the offsets neither skip nor repeat one.
 */
async function scopeCounts(subpath: string, since: Date): Promise<Count[]> {
	const rows: Count[] = [];
	for (let page = 0; page < TOP_MAX_PAGES; page++) {
		const { records } = await query({
			type: 'aggregation',
			subpath,
			filter_types: ['content'],
			search: `${dateRange('created_at', since)} ${LIVE_POST}`,
			aggregation_data: {
				group_by: ['owner_shortname'],
				reducers: [{ reducer_name: 'count', alias: 'n' }]
			},
			sort_by: 'owner_shortname',
			sort_type: 'ascending',
			limit: TOP_PAGE,
			offset: page * TOP_PAGE
		});
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			rows.push({ owner: a.owner_shortname, n: a.n });
		}
		if (records.length < TOP_PAGE) break;
	}
	return rows;
}

/**
 * Who posted most since `since` (a month's start, see monthStart) in `scopes` (Access.scopes):
 * every author's count per scope, summed and ranked here. Nothing is asked without scopes.
 */
export async function fetchTopContributors(
	scopes: readonly string[],
	since: Date = monthStart(new Date()),
	top = TOP_SHOWN
): Promise<Contributor[]> {
	if (!scopes.length) return [];
	const pages = await Promise.all(scopes.map((subpath) => scopeCounts(subpath, since)));
	return mergeCounts(pages, top);
}
