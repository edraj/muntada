import { cachedFollowTopicsState, cachedTopicFollows } from '$lib/forum/followTopics';
import type { MissedInput } from '$lib/forum/missed';
import { listMutes } from '$lib/forum/mutes';
import { missedFrom } from '$lib/forum/visits';
import type { TopicFollow } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import { mutes } from '$lib/state/mutes.svelte';
import { session } from '$lib/state/session.svelte';
import { visits } from '$lib/state/visits.svelte';

/**
 * What the What-you-missed reads take (forum/missed.ts MissedInput), gathered for the signed-in
 * member while `wanted()` holds: their visit's window, scopes, category and tag follows and mutes.
 * Each cached read sits in a derived of its own (as ListPage's `joinedQ`: a derived never depends
 * on state created while it runs, so a chained read would wait forever). Make it while a
 * component initializes: its reads live as long as the component.
 */
export class MissedSource {
	#wanted: () => boolean;

	constructor(wanted: () => boolean) {
		this.#wanted = wanted;
	}

	/** The signed-in member while wanted; null otherwise. */
	member = $derived.by(() =>
		this.#wanted() && session.isMember ? (session.user?.shortname ?? null) : null
	);
	/** The window's start for this visit (epoch ms); null on a first visit. */
	fromMs = $derived(missedFrom(visits.current)?.getTime() ?? null);

	#topicsState = $derived(this.member && this.fromMs !== null ? cachedFollowTopicsState() : null);
	#topicsQ = $derived.by(() => {
		const user = this.member;
		return user && this.#topicsState?.data === 'ready' ? cachedTopicFollows(user) : null;
	});

	/**
	 * The member's category and tag follows: null when the forum has none (not updated since round
	 * 2, or its marker could not be read), undefined while they are read.
	 */
	topics = $derived.by((): readonly TopicFollow[] | null | undefined => {
		const st = this.#topicsState;
		if (!st) return undefined;
		if (st.data === undefined) return st.error ? null : undefined;
		if (st.data !== 'ready') return null;
		const q = this.#topicsQ;
		if (!q) return undefined;
		return q.data ?? (q.error ? [] : undefined);
	});

	/** Everything the reads take, once it is all known; null before (or when not wanted). */
	input = $derived.by((): MissedInput | null => {
		const me = this.member;
		const from = this.fromMs;
		const topics = this.topics;
		const m = mutes.list;
		if (!me || from === null || topics === undefined || !m || !forum.settings) return null;
		const scopes = session.access.scopes;
		if (!scopes.length) return null;
		const categoryOf = (k: string) => forum.category(k);
		return {
			me,
			scopes,
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a value for the reads, never changed
			from: new Date(from),
			topics,
			categoryOf,
			mutes: listMutes(m, categoryOf, { me, categories: true })
		};
	});
}
