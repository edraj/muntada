/*
 * The members directory (/members): the forum's members as their profiles list them
 * (`/profiles/<user>/profile`, made at a member's first sign-in, so the directory is everyone who
 * has signed in at least once) but the unlisted ones (UNLISTED_TAG: banned accounts, and accounts
 * without a forum role such as the global admin that installed the forum) and deleted accounts'
 * (an inactive profile), a page at a time,
 * newest joined first, oldest first or by name, narrowed by a name typed in. One query a page; the avatars come with it (the profile's
 * attachments). The join date is the profile's creation, as on the profile page (profileSince).
 */
import { query, type ResponseEntry } from '$lib/dmart/client';
import { parseDmartDate, toProfile } from '$lib/model/mappers';
import { SUB } from '$lib/model/paths';
import type { Profile } from '$lib/model/types';
import { AVATAR_SHORTNAME, PROFILE_SHORTNAME } from './profiles';
import { UNLISTED_TAG } from './unlisted';
import { mediaFile } from './attachments';

export type MemberSort = 'newest' | 'oldest' | 'name';
export const MEMBER_SORTS: readonly MemberSort[] = ['newest', 'oldest', 'name'];
/** Members a page lists. */
export const MEMBERS_PAGE = 30;
/** Words of a name search that are looked for (each must match). */
const MAX_WORDS = 4;

export interface MemberRow {
	user: string;
	profile: Profile;
	/** When the profile was made (the member's first sign-in), or null when dmart left it out. */
	joined: Date | null;
}

export interface MembersPage {
	rows: MemberRow[];
	/** How many members match in all (every page). */
	total: number;
}

export function isMemberSort(v: unknown): v is MemberSort {
	return typeof v === 'string' && (MEMBER_SORTS as readonly string[]).includes(v);
}

/**
 * The words of a typed name, as a search may hold them: letters, marks, digits and `_` only (no
 * search syntax gets in), at most MAX_WORDS.
 */
export function nameWords(text: string): string[] {
	return text
		.split(/[^\p{L}\p{M}\p{N}_]+/u)
		.filter(Boolean)
		.slice(0, MAX_WORDS);
}

/**
 * The search for members whose display name or username holds every typed word (in any case:
 * dmart's `*…*` is an ILIKE); '' when nothing is typed. The username is matched after the
 * folder (`/profiles/…`), so a word like "pro" doesn't match every profile's path.
 */
export function memberSearch(text: string): string {
	return nameWords(text)
		.map((w) => `(@payload.body.displayname:*${w}* or @subpath:${SUB.profiles}/*${w}*)`)
		.join(' ');
}

const ORDER: Record<MemberSort, { sort_by: string; sort_type: 'ascending' | 'descending' }> = {
	newest: { sort_by: 'created_at', sort_type: 'descending' },
	oldest: { sort_by: 'created_at', sort_type: 'ascending' },
	name: { sort_by: 'payload.body.displayname', sort_type: 'ascending' }
};

/**
 * What every directory query also asks: no unlisted profile (banned or server accounts), and no
 * deleted account's (its member marked the profile inactive before deleting itself; the next
 * "Update forum" tags it unlisted as well).
 */
export const LISTED = `-@tags:${UNLISTED_TAG} -@is_active:false`;

/**
 * One page of the directory: `offset` members in, sorted, narrowed by `text`. An unlisted
 * profile is left out by the query itself, so the total and the pages stay right.
 */
export async function membersPage(o: {
	sort: MemberSort;
	text?: string;
	offset?: number;
	limit?: number;
}): Promise<MembersPage> {
	const search = [memberSearch(o.text ?? ''), LISTED].filter(Boolean).join(' ');
	const { records, total } = await query({
		type: 'search',
		subpath: SUB.profiles,
		filter_types: ['content'],
		filter_schema_names: ['profile'],
		search,
		...ORDER[o.sort],
		retrieve_json_payload: true,
		retrieve_attachments: true,
		retrieve_total: true,
		limit: o.limit ?? MEMBERS_PAGE,
		offset: Math.max(0, o.offset ?? 0)
	});
	const rows: MemberRow[] = [];
	for (const r of records) {
		if (r.shortname !== PROFILE_SHORTNAME) continue;
		// the avatar comes from the attachment, never from body.avatar (as profiles.ts reads it)
		const profile: Profile = {
			...toProfile(r),
			avatar: mediaFile(r as unknown as ResponseEntry, AVATAR_SHORTNAME)
		};
		const at = (r.attributes as { created_at?: unknown } | undefined)?.created_at;
		rows.push({
			user: profile.shortname,
			profile,
			joined: typeof at === 'string' && at ? parseDmartDate(at) : null
		});
	}
	return { rows, total };
}
