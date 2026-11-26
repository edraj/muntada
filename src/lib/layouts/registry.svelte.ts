/*
 * The layout registry (layout themes spec §6), split by surface so a page's static imports hold
 * only Default's parts for its own surface:
 * - `shellParts` (shellParts.ts): the front layout;
 * - `indexParts` (indexParts.ts): the categories page, and the home page's categories view;
 * - `listParts` (listParts.ts): the thread lists (ListPage), a category page and search;
 * - `threadParts` (threadParts.ts): the thread page.
 * One module importing every surface would put Default's thread view in the home page's bundle
 * (and the thread table in the categories page's).
 *
 * Each surface module builds its lookup with `surfaceRegistry`, from two things:
 * - its Default parts, imported statically from `default/<surface>.ts` and answered synchronously;
 * - a loader per layout key (`Record<LayoutKey, ...>`, so a new key fails to compile until every
 *   surface registers it). Default's loader just returns the static parts. A later layout's loader
 *   is one `import()` per surface, e.g. `classic: () => import('./classic/classic-list').then((m)
 *   => m.list)`, so a Classic forum's home page never downloads Classic's thread view, and a
 *   Default forum downloads none of Classic. Adding a layout changes only these maps, never the
 *   callers.
 *
 * The lookup returns null while a lazily loaded layout's parts are still loading; it is reactive,
 * so a derived that read null reads the parts once its loader has filled the map. A page draws a
 * neutral loading state meanwhile, never another layout's parts.
 *
 * A page must never draw in one layout and then swap to another (it would also lose an unsent
 * reply), so the parts are loaded before a page draws: `preloadLayouts` loads the given layouts
 * for every surface the app has imported so far (each lookup registers itself), not for all four,
 * so preloading keeps the split above. The shell and the category index follow the forum's layout
 * and are loaded only in it; the lists and the thread view in every content layout asked for.
 * Boot awaits it for the layouts in use before the app is ready (the first page's code, with its
 * surface, is in by then), and the front layout's `onNavigate` for the destination's, which
 * SvelteKit awaits after the destination's code is in and before it swaps the page; each for
 * PRELOAD_BOUND_MS at most (`within`).
 *
 * A load that fails (a chunk gone after a deploy, the network) is logged, and the lookup then
 * answers Default's parts for that key, so the page still works. Reads never retry it (a page
 * would swap layouts under the reader); the next preload, at the next navigation, does. That retry
 * may well fail again: a browser can keep a failed module fetch in its module map, so the same
 * URL fails until the page is reloaded and the retry only logs again. Default's fallback is the
 * real guarantee, not the retry.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { LayoutKey } from './keys';

/**
 * Which layout a surface draws in: the shell and the category index always follow the forum's
 * (`pageLayout.forum`); the lists and the thread view follow the content layout, which a category
 * may set (`contentLayout`).
 */
export type SurfaceFollows = 'forum' | 'content';

/** The layouts to load: the forum's, for the surfaces that follow it, and the content layouts. */
export interface LayoutsToLoad {
	forum: LayoutKey;
	content: readonly LayoutKey[];
}

/** Each surface's preloader: resolves when `key`'s parts for that surface are in, or fell back. */
const preloaders: { follows: SurfaceFollows; preload: (key: LayoutKey) => Promise<void> }[] = [];

/**
 * Loads layouts' parts for every surface imported so far: with `LayoutsToLoad`, the forum's
 * layout for the surfaces that follow the forum and the content layouts for the others (so a
 * Default forum with a Classic category never loads Classic's shell); with a list, every key for
 * every surface. Resolves (never rejects) once each is in, or failed and fell back to Default's.
 * Default's parts are bundled, so for Default it resolves at once.
 */
export async function preloadLayouts(layouts: readonly LayoutKey[] | LayoutsToLoad): Promise<void> {
	const keys = (follows: SurfaceFollows): readonly LayoutKey[] =>
		isKeyList(layouts) ? layouts : follows === 'forum' ? [layouts.forum] : layouts.content;
	await Promise.all(
		preloaders.flatMap(({ follows, preload }) => keys(follows).map((key) => preload(key)))
	);
}

/**
 * How long boot and a navigation wait for their layouts' code before going ahead regardless: a
 * stalled chunk must not keep a page from showing (the pages' neutral loading states cover the
 * rest, and the parts draw once they are in).
 */
export const PRELOAD_BOUND_MS = 4_000;

/** Resolves when `ready` does, or `ms` later, whichever comes first. */
export function within(ready: Promise<void>, ms: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stalled = new Promise<void>((r) => (timer = setTimeout(r, ms)));
	return Promise.race([ready, stalled]).finally(() => clearTimeout(timer));
}

function isKeyList(v: readonly LayoutKey[] | LayoutsToLoad): v is readonly LayoutKey[] {
	return Array.isArray(v);
}

/**
 * One surface's registry: the parts of `key`'s layout for that surface, or null while loading.
 * `follows` says which layouts `preloadLayouts` loads for it.
 */
export function surfaceRegistry<P>(
	bundled: Partial<Record<LayoutKey, P>>,
	loaders: Record<LayoutKey, () => Promise<P>>,
	follows: SurfaceFollows = 'content'
): (key: LayoutKey) => P | null {
	// The parts loaded for a key, or Default's once its load failed.
	const loaded = new SvelteMap<LayoutKey, P>();
	// Plain on purpose: written while a derived reads the lookup, which a reactive map forbids.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const loading = new Map<LayoutKey, Promise<void>>();
	// The keys whose last load failed: the next preload retries them, a read doesn't. Plain: no
	// reader needs to re-run when it changes (the fallback itself goes in `loaded`).
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const failed = new Set<LayoutKey>();

	/** Starts `key`'s loader; one that throws counts as a failed load, like a rejected import. */
	function start(key: LayoutKey): Promise<P> {
		try {
			return loaders[key]();
		} catch (e) {
			return Promise.reject(e);
		}
	}

	function load(key: LayoutKey): Promise<void> {
		const pending = loading.get(key);
		if (pending) return pending;
		const next = start(key)
			.then(
				(parts) => {
					failed.delete(key);
					loaded.set(key, parts);
				},
				(e: unknown) => {
					failed.add(key);
					console.error(`montada: the ${key} layout failed to load; drawing Default`, e);
					if (bundled.default && !loaded.has(key)) loaded.set(key, bundled.default);
				}
			)
			.finally(() => loading.delete(key));
		loading.set(key, next);
		return next;
	}

	preloaders.push({
		follows,
		preload: (key) =>
			bundled[key] || (loaded.has(key) && !failed.has(key)) ? Promise.resolve() : load(key)
	});

	return (key) => {
		const hit = bundled[key] ?? loaded.get(key);
		if (hit) return hit;
		if (!failed.has(key)) void load(key);
		return null;
	};
}
