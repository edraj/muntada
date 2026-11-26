/*
 * What a feed card reads beyond the row (Saha's extras, Jawab's reactions): each a keyed cache
 * entry. The keys and tags equal those of the pages that read the same data (PollBlock, the
 * thread page, the follow button), because `cached()` resets an entry's tags and options on every
 * call, and so one entry serves them all.
 */
import { listFollowRecords } from '$lib/forum/follows';
import { listVotes } from '$lib/forum/polls';
import { listReactions } from '$lib/forum/reactions';
import { getReply } from '$lib/forum/replies';
import { attachmentSubpath, followsPath, repliesSubpath } from '$lib/model/paths';
import type { FollowRecord, PollVote, PostRef, Reaction, Reply, Thread } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';

/** The key of cardReactions' entry for the thread at `ref` (a vote refetches it: HelpfulVote). */
export const cardReactionsKey = (ref: PostRef) => `card-reactions:${ref.subpath}/${ref.shortname}`;

/** The opening post's reactions only (a reaction write on the post invalidates it). */
export function cardReactions(t: Thread): Cached<Reaction[]> {
	const at = attachmentSubpath(t.ref);
	return cached(cardReactionsKey(t.ref), [at], () => listReactions(t.ref));
}

/** The poll's votes: PollBlock's own entry. */
export function cardVotes(t: Thread): Cached<PollVote[]> {
	const at = attachmentSubpath(t.ref);
	return cached(`votes:${at}`, [at], () => listVotes(t));
}

/** The accepted reply: the thread page's own entry; null (and no entry) when there is none. */
export function cardAnswer(t: Thread): Cached<Reply | null> | null {
	const name = t.body.accepted_reply;
	if (!name) return null;
	const at = repliesSubpath(t.ref);
	return cached(`reply:${at}/${name}`, [t.ref.subpath, at], () => getReply(t, name));
}

/** All the member's follow records (following and muted), one entry per page shared by every card. */
export function followRecords(user: string): Cached<FollowRecord[]> {
	const at = followsPath(user);
	return cached(`following:${user}`, [at], () => listFollowRecords(user));
}
