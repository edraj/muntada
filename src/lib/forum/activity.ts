import { query } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { LOOKBACK_DAYS, dayOfKey } from '$lib/model/activity';
import { isShortname } from '$lib/model/paths';
import { LIVE_POST } from './postCounts';

/*
 * The activity calendar's data (profiles): a member's live threads and replies per day, counted
 * by dmart itself. One aggregation per scope the reader can read (Access.scopes), grouped by
 * `@created_at|day` (dmart ≥ 1.7.18): at most one group per day, so a year is at most
 * LOOKBACK_DAYS groups however much the member posts, and no post is read.
 */

/** Groups asked for per scope: every day of the window fits (LOOKBACK_DAYS), so none is cut. */
export const DAY_GROUPS = 400;

/** The group key dmart names `@created_at|day`'s groups by. */
const DAY = 'created_at_day';

/**
 * Posts per day (`YYYY-MM-DD`, dmart's date of the post) of `user` in `scopes`, for the
 * LOOKBACK_DAYS days before `now` and after: one aggregation per scope. A name that isn't a
 * username reads nothing. Rejects when a scope's read fails, and when a group has no day (a
 * dmart that doesn't group by day): a calendar of empty days would say the member never posts.
 */
export async function postsPerDay(
	user: string,
	scopes: readonly string[],
	now: Date = new Date()
): Promise<Map<string, number>> {
	const out = new Map<string, number>();
	if (!isShortname(user) || !scopes.length) return out;
	// a day early: the window's edge is an instant, and the server's clock may run behind the
	// reader's; days before the calendar's first are dropped when it is drawn
	const from = new Date(now.getTime() - (LOOKBACK_DAYS + 1) * 86_400_000);
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				search: `@owner_shortname:${user} ${LIVE_POST} ${dateRange('created_at', from)}`,
				aggregation_data: {
					group_by: ['@created_at|day'],
					reducers: [{ reducer_name: 'count', alias: 'n' }]
				},
				limit: DAY_GROUPS
			})
		)
	);
	for (const { records } of pages) {
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			const key = a[DAY];
			if (typeof key !== 'string' || dayOfKey(key) === null)
				throw new Error('dmart did not count the posts by day');
			const n = Number(a.n);
			if (n > 0) out.set(key, (out.get(key) ?? 0) + n);
		}
	}
	return out;
}
