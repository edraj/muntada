import { query } from '$lib/dmart/client';
import type { Q } from '$lib/dmart/client';
import { toReply, toThread } from '$lib/model/mappers';
import type { Profile, Reply, Thread } from '$lib/model/types';
import { getProfile, profileSince } from './profiles';
import { NOT_DELETED, THREAD_ONLY } from './threads';

/** dmart's shortname rule; anything else can't own a post (and must not reach the search DSL). */
const CH = '(?:[A-Za-z0-9_\\u0621-\\u064A\\u0660-\\u0669]|[\\u064B-\\u065F])';
const SHORTNAME = new RegExp(`^${CH}{1,64}$`);

const newest = <T extends { createdAt: Date }>(a: T, b: T) =>
	b.createdAt.getTime() - a.createdAt.getTime();

/**
 * A user's newest threads and replies across the reader's scopes (Access.scopes), by
 * `owner_shortname`: one query of each kind per scope (`replies: false` skips the replies).
 */
export async function recentByUser(
	user: string,
	scopes: readonly string[],
	limit = 10,
	o: { replies?: boolean } = {}
): Promise<{ threads: Thread[]; replies: Reply[] }> {
	if (!SHORTNAME.test(user) || !scopes.length) return { threads: [], replies: [] };
	const who = `@owner_shortname:${user}`;
	const perScope = await Promise.all(
		scopes.map(async (subpath) => {
			const base: Q = {
				subpath,
				filter_types: ['content'],
				retrieve_json_payload: true,
				sort_by: 'created_at',
				sort_type: 'descending',
				limit
			};
			const [threads, replies] = await Promise.all([
				query({ ...base, search: `${who} ${THREAD_ONLY} ${NOT_DELETED}` }),
				o.replies === false
					? { records: [] }
					: query({ ...base, filter_schema_names: ['reply'], search: `${who} ${NOT_DELETED}` })
			]);
			return { threads: threads.records.map(toThread), replies: replies.records.map(toReply) };
		})
	);
	return {
		threads: perScope
			.flatMap((x) => x.threads)
			.sort(newest)
			.slice(0, limit),
		replies: perScope
			.flatMap((x) => x.replies)
			.sort(newest)
			.slice(0, limit)
	};
}

export interface ProfileCard {
	profile: Profile;
	/** When the forum profile was created (the user's first sign-in), or null. */
	since: Date | null;
}

/**
 * The user's forum profile plus its creation date: the memoized profile (getProfile) and its
 * join date (profileSince) come from one read, none when the page primed the user.
 */
export async function profileCard(user: string): Promise<ProfileCard | null> {
	if (!SHORTNAME.test(user)) return null;
	const [profile, since] = await Promise.all([getProfile(user), profileSince(user)]);
	return profile ? { profile, since } : null;
}
