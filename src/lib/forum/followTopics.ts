import { DmartError, create, getEntry, query, remove } from '$lib/dmart/client';
import {
	followTopicKey,
	isTopicTarget,
	toTopicFollow,
	topicFollowBody
} from '$lib/model/followTopics';
import { FOLLOW_TOPICS_READY, SUB, followsPath, isShortname } from '$lib/model/paths';
import type { TopicFollow, TopicKind } from '$lib/model/types';
import { cached, invalidateEveryTab, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/*
 * Following a category or a tag (round 2; model/followTopics.ts has the record). A member follows
 * from the category's or the tag's page, unfollows there or in the Following page's panel, and
 * muting a category unfollows it. The Following list then also shows the threads started there
 * since (lists.ts followingPage), and with the follow plugin a new thread there alerts them.
 * Everything waits for the forum's marker (/settings/follow_topics_ready, written by the install
 * and "Update forum"): before it, follow records take no category or tag.
 */

const SCHEMA = 'follow_record';
/** Category and tag follows read at most (one query). */
export const TOPICS_MAX = 200;

/** Whether "Update forum" brought category and tag follows (one read of its marker). */
export async function probeFollowTopics(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, FOLLOW_TOPICS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeFollowTopics through the shared cache (the settings folder holds the marker). */
export function cachedFollowTopicsState(): Cached<MemberTagsState> {
	return cached('follow-topics:state', [SUB.settings], probeFollowTopics, {
		maxAgeMs: 10 * 60_000
	});
}

/** The member's category and tag follows, newest first. */
export async function listTopicFollows(user: string): Promise<TopicFollow[]> {
	if (!isShortname(user)) return [];
	const { records } = await query({
		type: 'search',
		subpath: followsPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: [SCHEMA],
		search: '@payload.body.kind:category|tag',
		retrieve_json_payload: true,
		limit: TOPICS_MAX
	});
	return records
		.map(toTopicFollow)
		.filter((f): f is TopicFollow => f !== null)
		.sort((a, b) => b.since.getTime() - a.since.getTime());
}

/** listTopicFollows through the shared cache, tagged with the member's follows folder. */
export function cachedTopicFollows(user: string): Cached<TopicFollow[]> {
	return cached(`follow-topics:${user}`, [followsPath(user)], () => listTopicFollows(user));
}

/** Whether `follows` holds a follow of `target` as `kind`. */
export function followsTopic(
	follows: readonly TopicFollow[] | undefined,
	kind: TopicKind,
	target: string
): boolean {
	return !!follows?.some((f) => f.kind === kind && f.target === target);
}

/** SHORTNAME_ALREADY_EXIST on a create: followed already (another tab). */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** Not there (any more) on a delete. */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/** Follows a category (by key) or a tag; following it again changes nothing. */
export async function followTopic(user: string, kind: TopicKind, target: string): Promise<void> {
	if (!isShortname(user) || !isTopicTarget(kind, target)) throw new Error('nothing to follow');
	try {
		await create('content', followsPath(user), followTopicKey(kind, target), {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: SCHEMA,
				body: topicFollowBody(kind, target)
			}
		});
	} catch (e) {
		if (!isTaken(e)) throw e;
	} finally {
		invalidateEveryTab(followsPath(user));
	}
}

/** Stops following a category or a tag (its record goes); not following it is fine. */
export async function unfollowTopic(user: string, kind: TopicKind, target: string): Promise<void> {
	if (!isShortname(user)) return;
	try {
		await remove('content', followsPath(user), followTopicKey(kind, target));
	} catch (e) {
		if (!isGone(e)) throw e;
	} finally {
		invalidateEveryTab(followsPath(user));
	}
}
