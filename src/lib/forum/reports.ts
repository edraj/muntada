import { create, getEntry, query } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { fetchCategories } from './settings';
import { SUB, parsePostSubpath } from '$lib/model/paths';
import type { Category, Reply, Thread } from '$lib/model/types';

// Imported by the installer (which dev/seed.ts runs under tsx): keep this module state-free.

/** Report reasons, stored as these keys (translated as `post.reason_<key>`). */
export const REPORT_REASONS = ['spam', 'abuse', 'off_topic', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MAX_REPORT_NOTE = 1000;

type CategoryTier = Pick<Category, 'key' | 'tier'>;

/**
 * What a deleted category's reports are filed under: `~<key>`. `~` can't be in a category key
 * (CATEGORY_KEY), so a category created later with the same key never matches them: not in its
 * reports sweep (`@payload.body.category:<key>` is an exact match), not in a role's `reports`
 * row filter, not in the backfill. They stay private, so only admins read them.
 */
export function tombstone(key: string): string {
	return `~${key}`;
}

/** Whether a report's category is a deleted category's tombstone (`~<key>`). */
export function isTombstone(category: string): boolean {
	return category.startsWith('~');
}

/**
 * The category a report is filed under and whether it is private. The category is the stored one
 * when set, else the one in the target's path ('' when that fails). Private fails closed: true
 * for no category, an unknown one (a deleted category's tombstone included), one at the `priv`
 * tier, or a target under `/c/priv/` whatever its category's tier says (a category on its way
 * into `priv`, or a list read before it got there), so filing and the backfill agree.
 */
export function reportFields(
	target: { subpath: string; shortname: string },
	categories: readonly CategoryTier[],
	stored?: { category?: unknown }
): { category: string; private: boolean } {
	const loc = parsePostSubpath(target.subpath);
	const category =
		typeof stored?.category === 'string' && stored.category !== ''
			? stored.category
			: (loc?.category ?? '');
	const tier = isTombstone(category) ? undefined : categories.find((c) => c.key === category)?.tier;
	return {
		category,
		private: category === '' || tier === undefined || tier === 'priv' || loc?.tier === 'priv'
	};
}

/** Whether the post is readable where the page says it is (false on any failure). */
async function readableAt(target: { subpath: string; shortname: string }): Promise<boolean> {
	try {
		return (await getEntry('content', target.subpath, target.shortname)) !== null;
	} catch {
		return false;
	}
}

/**
 * Files an open report on a post at /reports (members may create there, not read). `private`
 * comes from a category read made now, not from a list the caller may have held for a while;
 * if that read fails the report is filed private (fail closed). So is a report on a post that
 * is no longer readable at the subpath the page names (one fresh read): it was moved or deleted
 * since the page loaded, perhaps into a private category.
 */
export async function reportPost(
	post: Thread | Reply,
	reason: string,
	note: string
): Promise<void> {
	const target = { subpath: post.ref.subpath, shortname: post.ref.shortname };
	const [cats, readable] = await Promise.all([
		fetchCategories().catch((): CategoryTier[] => []),
		readableAt(target)
	]);
	// no categories: the category is unknown, so the report is private
	const fields = reportFields(target, cats);
	await create('content', SUB.reports, 'auto', {
		is_active: true,
		payload: {
			content_type: 'json',
			schema_shortname: 'report',
			body: {
				target,
				reason,
				note: note.trim().slice(0, MAX_REPORT_NOTE),
				category: fields.category,
				private: fields.private || !readable,
				status: 'open',
				resolution: null
			}
		}
	});
}

export const REPORTS_BATCH = 1000;

/**
 * Every report record matching `search` ('' for all), paged by shortname so the pages stay
 * stable while reports are rewritten. dmart may cap `limit` below REPORTS_BATCH, so the offset
 * advances by what came back; it stops on an empty page or once the total is reached.
 */
export async function allReportRecords(
	search = '',
	opts?: { space?: string }
): Promise<ResponseRecord[]> {
	const out: ResponseRecord[] = [];
	for (let offset = 0; ;) {
		const { records, total } = await query(
			{
				subpath: SUB.reports,
				exact_subpath: true,
				filter_types: ['content'],
				filter_schema_names: ['report'],
				search,
				retrieve_json_payload: true,
				retrieve_total: true,
				sort_by: 'shortname',
				sort_type: 'ascending',
				offset,
				limit: REPORTS_BATCH
			},
			opts
		);
		if (records.length === 0) return out;
		out.push(...records);
		offset += records.length;
		if (offset >= total) return out;
	}
}
