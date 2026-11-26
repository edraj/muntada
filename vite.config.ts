import { defineConfig } from 'vitest/config';
import type { Plugin, Rolldown } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';

/** A module id under src/ matching `path` (a regular expression source, `/` for a separator). */
const src = (path: string) => new RegExp(`[\\\\/]src[\\\\/](?:${path.replaceAll('/', '[\\\\/]')})`);

/**
 * Chunk groups for the client build (layout themes: Default's pages keep their stage-1 weight).
 * The lazy layouts' parts (classic-*.ts, saha-*.ts, jawab-*.ts, halqa-*.ts) import some of the
 * modules Default's pages load statically. Rolldown takes each such module out of the chunk it
 * shared with its Default neighbours into a chunk of its own, which every Default page using it
 * then requests and which compresses alone: a thread page's code in two chunks, and tiny chunks of
 * one module each. Each group below puts such modules back with neighbours that the very same
 * Default pages load (the build's manifest shows identical route sets), so no page downloads more
 * than before, only in fewer chunks that compress better; the lazy chunks import them from there.
 * - `tags: ['$initial']` keeps out modules that only lazy code loads (Classic's own, the member
 *   parts), so a group never makes a page load lazy code.
 * - `includeDependenciesRecursively: false` keeps a group to its own modules (else it would take
 *   in their imports, the Svelte runtime included); Rolldown then needs entry chunks that may
 *   export more than their module does ('allow-extension' in place of SvelteKit's 'strict': every
 *   entry keeps its own exports).
 * A module added to a group must be loaded by the same pages as the rest of it.
 */
const GROUPS: { name: string; test: RegExp }[] = [
	// The thread page (/t/…): its node's own modules and the thread components it shares with
	// Classic's thread view, and the icons only those components draw (PostBody's quote link,
	// ThreadStates' "not found").
	{
		name: 'thread',
		test: new RegExp(
			[
				src(
					[
						'routes/\\(front\\)/t/',
						'lib/components/thread/',
						'lib/components/post/(PollBlock|ReactionBar|CustomFields|ReactionTooltip)\\.svelte',
						'lib/forum/(polls|reactions)\\.ts',
						'lib/layouts/(default/(ThreadView|ThreadTopBar|thread)\\.|threadParts\\.|classic/paging\\.)'
					].join('|')
				).source,
				/[\\/]@lucide[\\/]svelte[\\/]dist[\\/]icons[\\/](?:file-x|corner-up-left)\.svelte(?:$|\?)/
					.source
			].join('|')
		)
	},
	// The pages with reply lists (the lists, search, a thread): "Load more" and the read records.
	{ name: 'reads', test: src('lib/(components/forum/LoadMore\\.svelte|forum/reads\\.ts)') },
	// The category index (/categories, and / showing the categories): its parts and thread counts
	// (Saha's and Jawab's side columns read the counts).
	{
		name: 'indexParts',
		test: src(
			'lib/(components/lists/(CategoryIndexSkeleton|CategoryTable)\\.svelte|forum/categoryCounts\\.ts|layouts/(default/categoryIndex|indexParts)\\.ts)'
		)
	},
	// Every page with the bell: the notifications and the reply reads behind them (Saha's and
	// Jawab's cards read an accepted answer).
	{
		name: 'notifications',
		test: src('lib/forum/(replyWindow|conversations|replies|notifications)\\.ts')
	},
	// Every front-office page: the rail's list icons (Saha's cards draw Follow's bookmark).
	{
		name: 'trending-up',
		test: /[\\/]@lucide[\\/]svelte[\\/]dist[\\/]icons[\\/](?:bookmark|rows-3|trending-up)\.svelte(?:$|\?)/
	},
	// Every front-office page: the rail's count badge and the layout in use.
	{
		name: 'front',
		test: src('lib/(components/shell/CountBadge\\.svelte|layouts/current\\.svelte\\.ts)')
	},
	// Every page: the page skeleton, the layout registry, the spoiler listener (root layout) and the
	// applied color scheme (the root layout's theme; rich/placeholders.ts reads it for diagrams).
	{
		name: 'layouts',
		test: src(
			[
				'lib/components/shell/PageSkeleton\\.svelte',
				'lib/layouts/(registry\\.svelte|resolve)\\.ts',
				'lib/spoilers\\.ts',
				'lib/theme/scheme\\.svelte\\.ts'
			].join('|')
		)
	}
];

/**
 * The client build's chunking (GROUPS) and dynamic-import preloading. For each `import()`, Vite
 * lists the chunks to preload with it (`__vite__mapDeps`, in the importing chunk). The importing
 * chunk only runs once its own static imports are in, so those are left out of its lists: a
 * preload of a loaded chunk does nothing, but its name costs every page that loads the importer
 * (a lazy layout part names some 40 chunks Default's page has already loaded).
 */
function clientChunks(): Plugin {
	let bundle: Rolldown.OutputBundle | undefined;
	let loaded = new Map<string, Set<string>>();
	/** `host` and the chunks it imports statically, transitively. */
	function loadedWith(host: string): Set<string> {
		let out = loaded.get(host);
		if (out) return out;
		out = new Set();
		const todo = [host];
		while (todo.length) {
			const f = todo.pop()!;
			if (out.has(f)) continue;
			out.add(f);
			const c = bundle?.[f];
			if (c?.type === 'chunk') todo.push(...c.imports);
		}
		loaded.set(host, out);
		return out;
	}
	return {
		name: 'montada:client-chunks',
		// runs before Vite's own generateBundle, which asks resolveDependencies
		generateBundle: {
			order: 'pre',
			handler(_, b) {
				bundle = b;
				loaded = new Map();
			}
		},
		config: {
			// after SvelteKit's own config: it marks its server build `build.ssr`
			order: 'post',
			handler(config) {
				if (config.build?.ssr) return;
				return {
					build: {
						modulePreload: {
							resolveDependencies: (_file, deps, { hostId }) => {
								const have = loadedWith(hostId);
								return deps.filter((d) => !have.has(d));
							}
						},
						rolldownOptions: {
							preserveEntrySignatures: 'allow-extension',
							output: {
								codeSplitting: {
									groups: GROUPS.map((g) => ({
										...g,
										tags: ['$initial'],
										includeDependenciesRecursively: false
									}))
								}
							}
						}
					}
				};
			}
		}
	};
}

/**
 * The lazy layout entries (src/lib/layouts/<layout>/<layout>-*.ts) and how many each layout has:
 * Classic's four (shell, index, list, thread), Saha's, Jawab's and Halqa's three each (shell, list,
 * thread).
 */
const LAZY_LAYOUT_ENTRIES: Record<string, number> = { classic: 4, saha: 3, jawab: 3, halqa: 3 };
const LAZY_ENTRY = src('lib/layouts/(classic|saha|jawab|halqa)/\\1-[a-z]+\\.ts$');

/**
 * Guards for the client build's chunk graph, checked once it is final: `allow-extension` (GROUPS)
 * lets Rolldown join modules into chunks without the 'strict' entry signatures' guarantees, so
 * the build fails (rather than a page breaking at runtime or growing) when
 * - two chunks import each other statically, directly or not (a cycle can run a module before
 *   one it imports);
 * - a SvelteKit entry (start, app, a route node) reaches one of a lazy layout's entry chunks
 *   through static imports (a Default page would download that layout's code).
 */
function chunkGuards(): Plugin {
	return {
		name: 'montada:chunk-guards',
		generateBundle: {
			order: 'post',
			handler(_, bundle) {
				if (this.environment.config.build.ssr) return;
				const chunks = new Map<string, Rolldown.OutputChunk>();
				for (const c of Object.values(bundle)) if (c.type === 'chunk') chunks.set(c.fileName, c);
				// chunk file name -> the layout whose entry it is
				const lazy = new Map<string, string>();
				const count: Record<string, number> = {};
				for (const c of chunks.values()) {
					const layout = c.isDynamicEntry
						? LAZY_ENTRY.exec(c.facadeModuleId ?? '')?.[1]
						: undefined;
					if (!layout) continue;
					lazy.set(c.fileName, layout);
					count[layout] = (count[layout] ?? 0) + 1;
				}
				for (const [layout, expected] of Object.entries(LAZY_LAYOUT_ENTRIES)) {
					if ((count[layout] ?? 0) !== expected) {
						this.error(
							`expected ${expected} ${layout}-* entry chunks, found ${count[layout] ?? 0}`
						);
					}
				}
				// depth-first over static imports: 1 on the path being walked, 2 done
				const state = new Map<string, 1 | 2>();
				const walk = (f: string, path: string[]): void => {
					if (state.get(f) === 2) return;
					if (state.get(f) === 1) {
						this.error(
							`static import cycle between chunks: ${[...path.slice(path.indexOf(f)), f].join(' -> ')}`
						);
					}
					state.set(f, 1);
					for (const i of chunks.get(f)?.imports ?? []) walk(i, [...path, f]);
					state.set(f, 2);
				};
				for (const f of chunks.keys()) walk(f, []);
				for (const entry of [...chunks.values()].filter((c) => c.isEntry)) {
					const seen = new Set<string>();
					const todo = [entry.fileName];
					while (todo.length) {
						const f = todo.pop()!;
						if (seen.has(f)) continue;
						seen.add(f);
						if (lazy.has(f)) {
							this.error(
								`${entry.fileName} loads ${lazy.get(f)}'s ${f} statically: pages on other layouts would download it`
							);
						}
						todo.push(...(chunks.get(f)?.imports ?? []));
					}
				}
			}
		}
	};
}

export default defineConfig({
	plugins: [tailwindcss(), sveltekit(), clientChunks(), chunkGuards()],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				// components mount client-side: resolve svelte's browser build
				resolve: { conditions: ['browser'] },
				test: {
					name: 'unit',
					environment: 'jsdom',
					include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'plugins/**/*.test.ts']
				}
			},
			{
				extends: './vite.config.ts',
				test: {
					name: 'integration',
					environment: 'node',
					include: ['tests/integration/**/*.int.test.ts'],
					fileParallelism: false
				}
			}
		]
	}
});
