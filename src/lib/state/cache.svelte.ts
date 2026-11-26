import { createSubscriber } from 'svelte/reactivity';

/**
 * A keyed, stale-while-revalidate query cache.
 *
 * Usage in a component:
 *   const threads = $derived(cached(`cat:${key}`, [categoryPath(tier, key)], () => listThreads(cat)));
 *   {#if threads.loading && !threads.data}…skeleton…{/if}
 *
 * - `data` is an immutable snapshot (replaced wholesale on refresh); don't mutate it.
 * - `tags` are dmart subpaths; `invalidate(subpath)` refreshes every entry with a related tag.
 * - An entry read by a mounted component is "in use" and refetches on invalidation; an
 *   entry nobody reads only gets marked stale and refetches the next time `cached()` asks for it.
 *   Two options temper that: `onInvalidate: 'mark'` only ever marks the entry (a list's later
 *   pages), and `minIntervalMs` refetches it at most once per interval (costly counts).
 * - Put only the `cached()` call inside the `$derived`; read `.data/.loading/.error` in the
 *   template. A failed entry is retried by `cached()` at most every 5 s (or via `refresh()`).
 * - Freshness without live events: an entry the live socket does not cover (`setLiveCoverage`;
 *   anonymous visitors have no socket at all) is refetched when it is older than 30 s and
 *   `cached()` asks for it again, or when the window regains focus or becomes visible while
 *   it is on screen. Its old data stays visible meanwhile (stale-while-revalidate).
 */
export interface Cached<T> {
	readonly data: T | undefined;
	readonly error: Error | null;
	readonly loading: boolean;
	refresh(): Promise<void>;
}

const WINDOW_MS = 300; // invalidations of one key coalesce into one refetch per window
const RETRY_FAILED_MS = 5000; // cached() retries a failed entry at most this often
const GRACE_MS = 10_000; // read within this long ago (outside an effect) still counts as in use
const EVICT_MS = 10 * 60_000; // unread entries are dropped after this long
const MAX_ENTRIES = 300;
const MAX_AGE_MS = 30_000; // data live events do not keep fresh is refetched after this long

type Timer = ReturnType<typeof setTimeout>;

/** What an invalidation does to an entry in use: refetch it, or only mark it stale. */
export type OnInvalidate = 'refetch' | 'mark';

export interface CacheOptions {
	/** Replaces the 30 s after which data live events don't cover is refetched. */
	maxAgeMs?: number;
	/**
	 * 'mark': an invalidation only marks the entry stale, even on screen; it refetches the next
	 * time `cached()` asks for it (a later page of a list: Load more, coming back).
	 */
	onInvalidate?: OnInvalidate;
	/**
	 * Invalidations refetch the entry at most once per this long: those inside the interval
	 * collapse into one refetch at its end (counts on a busy forum).
	 */
	minIntervalMs?: number;
}

function norm(p: string): string {
	const s = p.trim().replace(/^\/+/, '').replace(/\/+$/, '');
	return '/' + s;
}

// Which subpaths the live socket currently delivers events for (set by live.svelte.ts).
let liveCovers: (subpath: string) => boolean = () => false;

/** Live reports which subpaths its socket keeps fresh right now (none while it is closed). */
export function setLiveCoverage(covers: (subpath: string) => boolean): void {
	liveCovers = covers;
}

/**
 * Whether data fetched at `fetchedAt` for these tags should be refetched: it is older than
 * `maxAgeMs` (30 s by default) and the live socket does not cover every tag. Data never fetched
 * (0) is not outdated.
 */
export function outdated(
	fetchedAt: number,
	tags: readonly string[],
	now = Date.now(),
	maxAgeMs = MAX_AGE_MS
): boolean {
	if (!fetchedAt || now - fetchedAt < maxAgeMs) return false;
	return !tags.length || !tags.every((t) => liveCovers(norm(t)));
}

function related(tag: string, subpath: string): boolean {
	if (tag === '/' || subpath === '/') return true;
	return tag === subpath || subpath.startsWith(tag + '/') || tag.startsWith(subpath + '/');
}

class Entry<T> implements Cached<T> {
	#data = $state.raw<T | undefined>(undefined);
	#error = $state.raw<Error | null>(null);
	#loading = $state(true);
	#subscribe: () => void;
	#inflight: Promise<void> | null = null;
	#again = false;
	#timer: Timer | null = null;
	#gen = 0; // bumped on an identity change: results of older fetches are discarded

	// Plain (untracked) bookkeeping, safe to read inside $derived.
	watched = false;
	lastUsed = Date.now();
	stale = false;
	failed = false;
	failedAt = 0;
	fetchedAt = 0; // when the data last arrived (0: never)
	startedAt = 0; // when the last fetch started (0: never)
	onInvalidate: OnInvalidate = 'refetch';
	minIntervalMs = 0;

	constructor(
		readonly key: string,
		public tags: string[],
		public fetcher: () => Promise<T>,
		public maxAgeMs = MAX_AGE_MS
	) {
		this.#subscribe = createSubscriber(() => {
			this.watched = true;
			return () => {
				this.watched = false;
				this.lastUsed = Date.now();
			};
		});
	}

	#touch(): void {
		this.#subscribe();
		this.lastUsed = Date.now();
	}

	get data(): T | undefined {
		this.#touch();
		return this.#data;
	}
	get error(): Error | null {
		this.#touch();
		return this.#error;
	}
	get loading(): boolean {
		this.#touch();
		return this.#loading;
	}

	get inUse(): boolean {
		return this.watched || Date.now() - this.lastUsed < GRACE_MS;
	}

	get busy(): boolean {
		return this.#inflight !== null;
	}

	/** A coalesced refetch is waiting for its window (schedule()). */
	get scheduled(): boolean {
		return this.#timer !== null;
	}

	/** Older than its max age and not kept fresh by live events (failed entries retry on their own). */
	get old(): boolean {
		return !this.failed && outdated(this.fetchedAt, this.tags, Date.now(), this.maxAgeMs);
	}

	refresh = (): Promise<void> => {
		if (this.#inflight) return this.#inflight;
		this.#loading = true;
		return this.start();
	};

	/** Starts the fetch loop; `loading` must already be true. */
	start(): Promise<void> {
		this.#inflight = (async () => {
			// Defer: cached() may run inside a $derived, where the fetcher must not read or write state.
			await Promise.resolve();
			try {
				do {
					this.#again = false;
					this.stale = false;
					this.startedAt = Date.now();
					const gen = this.#gen;
					try {
						const d = await this.fetcher();
						if (gen !== this.#gen) {
							this.#again = true; // fetched as the previous identity: discard, refetch
							continue;
						}
						this.#data = d;
						this.#error = null;
						this.failed = false;
						this.fetchedAt = Date.now();
					} catch (e) {
						if (gen !== this.#gen) {
							this.#again = true;
							continue;
						}
						this.#error = e instanceof Error ? e : new Error(String(e));
						this.failed = true;
						this.failedAt = Date.now();
					}
				} while (this.#again);
			} finally {
				this.#inflight = null;
				this.#loading = false;
			}
		})();
		return this.#inflight;
	}

	/** Identity changed: forget everything this entry knew (nothing of the previous user may show). */
	reset(): void {
		this.#gen++;
		this.cancel();
		this.#data = undefined;
		this.#error = null;
		this.#loading = true;
		this.failed = false;
		this.stale = false;
		this.fetchedAt = 0;
	}

	/** Refetch now, or once more right after the fetch in flight (it may predate the change). */
	revalidate(): void {
		if (this.#inflight) this.#again = true;
		else void this.refresh();
	}

	/**
	 * Coalesced revalidation: one refetch `delay` from now (WINDOW_MS by default), however many
	 * events arrive meanwhile. An entry off screen by then is only marked stale.
	 */
	schedule(delay = WINDOW_MS): void {
		if (this.#timer) return;
		this.#timer = setTimeout(() => {
			this.#timer = null;
			if (this.inUse) this.revalidate();
			else this.stale = true;
		}, delay);
	}

	/** One of its tags was invalidated (see the options). */
	invalidated(): void {
		if (!this.inUse || this.onInvalidate === 'mark') {
			this.stale = true;
			return;
		}
		// Within minIntervalMs of the last fetch: one refetch when the interval ends.
		this.schedule(Math.max(WINDOW_MS, this.startedAt + this.minIntervalMs - Date.now()));
	}

	cancel(): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
	}
}

// Not reactive on purpose: each Entry carries its own $state; the registry is bookkeeping.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const entries = new Map<string, Entry<unknown>>();

function sweep(): void {
	const now = Date.now();
	for (const [k, e] of entries) {
		if (!e.watched && !e.busy && now - e.lastUsed > EVICT_MS) {
			e.cancel();
			entries.delete(k);
		}
	}
	if (entries.size < MAX_ENTRIES) return;
	const idle = [...entries.values()]
		.filter((e) => !e.watched && !e.busy)
		.sort((a, b) => a.lastUsed - b.lastUsed);
	for (const e of idle.slice(0, entries.size - MAX_ENTRIES + 1)) {
		e.cancel();
		entries.delete(e.key);
	}
}

/**
 * Returns the entry for `key`, creating and fetching it on first use (dedupes by key).
 * `maxAgeMs` replaces the 30 s after which data live events don't cover is refetched (costly
 * aggregates such as the rail counts use minutes); `onInvalidate` and `minIntervalMs` temper
 * what invalidations do (see CacheOptions). Every call sets the options anew: callers sharing a
 * key pass the same ones.
 */
export function cached<T>(
	key: string,
	tags: string[],
	fetcher: () => Promise<T>,
	opts: CacheOptions = {}
): Cached<T> {
	const maxAgeMs = opts.maxAgeMs ?? MAX_AGE_MS;
	const hit = entries.get(key) as Entry<T> | undefined;
	if (hit) {
		hit.tags = tags;
		hit.fetcher = fetcher;
		hit.maxAgeMs = maxAgeMs;
		hit.onInvalidate = opts.onInvalidate ?? 'refetch';
		hit.minIntervalMs = opts.minIntervalMs ?? 0;
		hit.lastUsed = Date.now();
		const retry = hit.failed && Date.now() - hit.failedAt >= RETRY_FAILED_MS;
		if ((hit.stale || retry || hit.old) && !hit.busy)
			queueMicrotask(() => {
				if (!hit.busy) hit.revalidate(); // several reuses in one tick start one fetch
			});
		return hit;
	}
	sweep();
	const e = new Entry<T>(key, tags, fetcher, maxAgeMs);
	e.onInvalidate = opts.onInvalidate ?? 'refetch';
	e.minIntervalMs = opts.minIntervalMs ?? 0;
	entries.set(key, e as Entry<unknown>);
	void e.start();
	return e;
}

/** Whether the cache holds an entry for `key` (loaded, loading or failed); never fetches. */
export function isCached(key: string): boolean {
	return entries.has(key);
}

/**
 * Whether `key` has no entry yet, or its entry is due a refetch: stale, older than its max age
 * (and not kept fresh by live events), failed at least 5 s ago, or with a refetch scheduled.
 * False while a fetch is in flight. Never fetches: a page that reads many keys in one batch
 * (primeBadges) asks this first, then hands the batch to the entries (refetchNow).
 */
export function needsFetch(key: string): boolean {
	const e = entries.get(key);
	if (!e) return true;
	if (e.busy) return false;
	const retry = e.failed && Date.now() - e.failedAt >= RETRY_FAILED_MS;
	return e.stale || e.old || retry || e.scheduled;
}

/**
 * Refetches `key` now, replacing a refetch scheduled for later; nothing without an entry or
 * while a fetch is in flight.
 */
export function refetchNow(key: string): void {
	const e = entries.get(key);
	if (!e || e.busy) return;
	e.cancel();
	void e.refresh();
}

/**
 * Refreshes every in-use entry with a tag that is a prefix of, or prefixed by, `subpath`
 * (whole path segments; '/' matches everything). Coalesced per key in a 300 ms window (or at
 * the end of the entry's minIntervalMs). Entries not in use, and those with
 * `onInvalidate: 'mark'`, are only marked stale.
 */
export function invalidate(subpath: string): void {
	const sp = norm(subpath);
	for (const e of entries.values()) {
		if (e.tags.some((t) => related(norm(t), sp))) e.invalidated();
	}
}

/** The channel the forum's open tabs (same origin) tell each other about writes on. */
export const TABS_CHANNEL = 'montada-cache';

// Created at load, so every tab listens; a message from another tab invalidates here only.
const tabs: BroadcastChannel | null =
	typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(TABS_CHANNEL);
if (tabs) {
	tabs.onmessage = (e: MessageEvent) => {
		const sp = (e.data as { invalidate?: unknown } | null)?.invalidate;
		if (typeof sp === 'string') invalidate(sp);
	};
	// Node (tests, dev scripts): don't keep the process alive for this listener.
	(tabs as BroadcastChannel & { unref?: () => void }).unref?.();
}

/**
 * `invalidate` here and in the forum's other open tabs: for writes other tabs would otherwise
 * keep showing until the data's max age (member tags, which tabs keep for 10 minutes).
 */
export function invalidateEveryTab(subpath: string): void {
	invalidate(subpath);
	tabs?.postMessage({ invalidate: subpath });
}

/**
 * Identity changed (sign-in, sign-out, expiry): every entry forgets its data and error first,
 * so nothing fetched as the previous user can stay on screen, even when the refetch fails.
 * Entries on screen refetch now; the rest are dropped.
 */
export function invalidateAll(): void {
	for (const [k, e] of entries) {
		e.reset();
		if (e.inUse) e.revalidate();
		else entries.delete(k);
	}
}

/** Refetches every on-screen entry that is older than 30 s and not covered by live events. */
export function revalidateOld(): void {
	for (const e of entries.values()) if (e.inUse && !e.busy && e.old) e.schedule();
}

// Bookkeeping, not reactive state (like `entries`).
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const refocusHandlers = new Set<() => void>();

/** Runs `fn` whenever the window regains focus or the page becomes visible; returns the remover. */
export function onRefocus(fn: () => void): () => void {
	refocusHandlers.add(fn);
	return () => {
		refocusHandlers.delete(fn);
	};
}

function refocused(): void {
	revalidateOld();
	for (const fn of refocusHandlers) {
		try {
			fn();
		} catch (err) {
			console.error('montada: refocus handler failed', err);
		}
	}
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
	window.addEventListener('focus', refocused);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') refocused();
	});
}
