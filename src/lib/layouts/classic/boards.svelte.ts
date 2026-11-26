/*
 * What Classic's board rows need, shared by the category index and the category page's
 * sub-forums: the forum numbers (cached by scopes), each row rolled up, whether a row's last post
 * is new to you (one batched read-records fetch by every last post's thread key), and the last
 * posters' profiles primed once. Call it while a component initialises; `rows` is read reactively.
 */
import { onMount, untrack } from 'svelte';
import { FORUM_NUMBERS_MAX_AGE_MS, forumNumbers } from '$lib/forum/classicIndex';
import { COUNTS_MIN_INTERVAL_MS } from '$lib/forum/lists';
import { primeProfiles } from '$lib/forum/profiles';
import { fetchReads } from '$lib/forum/reads';
import { readsPath } from '$lib/model/paths';
import type { ReadRecord } from '$lib/model/types';
import { cached, onRefocus, type Cached } from '$lib/state/cache.svelte';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';
import { isNewToYou, litSubsOf, rollUp, type ForumNumbers } from './rollup';
import type { ForumRow } from './sections';

export interface Boards {
	readonly scopes: string[];
	readonly numbersQ: Cached<Map<string, ForumNumbers>> | null;
	/** Per category key, not rolled up. */
	readonly per: ReadonlyMap<string, ForumNumbers>;
	/** Per row's category key, with its sub-forums added in. */
	readonly rolled: ReadonlyMap<string, ForumNumbers>;
	/** Per row's category key, the sub-forums whose last post is new to you. */
	readonly litSubs: ReadonlyMap<string, ReadonlySet<string>>;
	/** Whether this last post is new to you (always false for visitors). */
	fresh(n: ForumNumbers | undefined): boolean;
}

export function useBoards(rows: () => ForumRow[]): Boards {
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);

	const numbersQ = $derived.by(() => {
		const sc = scopes;
		if (!sc.length) return null;
		return cached(`classic:numbers:${scopeKey}`, [...sc], () => forumNumbers(sc), {
			maxAgeMs: FORUM_NUMBERS_MAX_AGE_MS,
			minIntervalMs: COUNTS_MIN_INTERVAL_MS
		});
	});
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- derived, never mutated
	const per = $derived(numbersQ?.data ?? new Map<string, ForumNumbers>());
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- derived, never mutated
	const rolled = $derived(new Map(rows().map((r) => [r.category.key, rollUp(r, per)])));

	// One read-records fetch for every last post on the page (rows and sub-forums).
	const readKeys = $derived.by(() => {
		const keys: string[] = [];
		for (const r of rows()) {
			for (const c of [r.category, ...r.subs]) {
				const k = per.get(c.key)?.last?.threadKey;
				if (k && !keys.includes(k)) keys.push(k);
			}
		}
		return keys.sort();
	});
	const readsQ = $derived.by(() => {
		const user = member;
		const keys = readKeys;
		if (!user || !keys.length) return null;
		return cached(`reads:${user}:${keys.join(',')}`, [readsPath(user)], () =>
			fetchReads(user, keys)
		);
	});
	let lastReads = $state.raw<{ user: string; reads: Map<string, ReadRecord> } | null>(null);
	$effect(() => {
		const reads = readsQ?.data;
		const user = member;
		if (reads && user) lastReads = { user, reads };
	});
	const reads = $derived(
		readsQ?.data ?? (lastReads && lastReads.user === member ? lastReads.reads : null)
	);

	function fresh(n: ForumNumbers | undefined): boolean {
		const last = n?.last ?? null;
		if (!member || !last || !reads) return false;
		return isNewToYou(last, last.threadKey ? reads.get(last.threadKey) : undefined, true);
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- derived, never mutated
	const litSubs = $derived(new Map(rows().map((r) => [r.category.key, litSubsOf(r, per, fresh)])));

	// The last posts' authors: their avatars and names in one profiles query, before the rows
	// mount (and again on refocus), not one fetch per row.
	const authors = $derived.by(() => {
		const out: string[] = [];
		for (const r of rows()) {
			const u = rolled.get(r.category.key)?.last?.author;
			if (u && !out.includes(u)) out.push(u);
		}
		return out;
	});
	$effect.pre(() => {
		const users = authors;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(authors)));

	return {
		get scopes() {
			return scopes;
		},
		get numbersQ() {
			return numbersQ;
		},
		get per() {
			return per;
		},
		get rolled() {
			return rolled;
		},
		get litSubs() {
			return litSubs;
		},
		fresh
	};
}
