import { dateRange } from '$lib/dmart/dates';
import { isShortname } from '$lib/model/paths';
import { cleanTag, isSafeTag } from '$lib/model/tags';

/*
 * The search page's filters (author, tag, date, solved) as URL params, and the dmart search
 * clauses they become. A value that fails its check is dropped, never put into a search.
 */

export type DatePreset = 'd' | 'w' | 'm' | 'y';
export type SolvedStatus = 'solved' | 'unsolved';

export interface SearchFilters {
	author?: string;
	tag?: string;
	date?: DatePreset;
	status?: SolvedStatus;
}

/** How far back each date preset reaches. */
export const DATE_PRESET_DAYS: Record<DatePreset, number> = { d: 1, w: 7, m: 30, y: 365 };

const isDate = (v: string | null | undefined): v is DatePreset =>
	v === 'd' || v === 'w' || v === 'm' || v === 'y';
const isStatus = (v: string | null | undefined): v is SolvedStatus =>
	v === 'solved' || v === 'unsolved';

/** A typed author as a username: trimmed, without the one "@" a mention puts before it. */
export function cleanAuthor(v: string): string {
	return v.trim().replace(/^@/, '');
}

export function parseSearchFilters(p: URLSearchParams): SearchFilters {
	const f: SearchFilters = {};
	const author = cleanAuthor(p.get('author') ?? '');
	if (author && isShortname(author)) f.author = author;
	const tag = cleanTag(p.get('tag') ?? '');
	if (tag) f.tag = tag;
	const date = p.get('date');
	if (isDate(date)) f.date = date;
	const status = p.get('status');
	if (isStatus(status)) f.status = status;
	return f;
}

export function hasFilters(f: SearchFilters): boolean {
	return !!(f.author || f.tag || f.date || f.status);
}

const DAY_MS = 86_400_000;

/**
 * The schema clause and the filter clauses, space-joined. Replies carry no tags and no accepted
 * answer, so a tag or a status leaves them out; a status narrows to the Q&A threads. null when
 * nothing can match (a status filter on a forum with no Q&A post type).
 */
export function filterSearch(
	f: SearchFilters,
	o: { now: Date; qaSchemas: readonly string[] }
): string | null {
	const author = f.author && isShortname(f.author) ? f.author : '';
	const tag = f.tag && isSafeTag(f.tag) ? f.tag : '';
	const status = isStatus(f.status) ? f.status : undefined;
	const out: string[] = [];
	if (status) {
		if (!o.qaSchemas.length) return null;
		out.push(`@payload.schema_shortname:${o.qaSchemas.join('|')}`);
	} else {
		out.push(
			tag ? '@payload.schema_shortname:thread_*' : '@payload.schema_shortname:reply|thread_*'
		);
	}
	if (author) out.push(`@owner_shortname:${author}`);
	if (tag) out.push(`@payload.body.tags:${tag}`);
	if (isDate(f.date)) {
		const from = new Date(o.now.getTime() - DATE_PRESET_DAYS[f.date] * DAY_MS);
		out.push(dateRange('created_at', from));
	}
	if (status === 'solved') out.push('-@payload.body.accepted_reply:null');
	else if (status === 'unsolved') out.push('@payload.body.accepted_reply:null');
	return out.join(' ');
}
