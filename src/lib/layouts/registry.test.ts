import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import CategoryTable from '$lib/components/lists/CategoryTable.svelte';
import ThreadTable from '$lib/components/lists/ThreadTable.svelte';
import CategoryIntro from './default/CategoryIntro.svelte';
import ListHeading from './default/ListHeading.svelte';
import Shell from './default/Shell.svelte';
import ThreadView from './default/ThreadView.svelte';
import { indexParts } from './indexParts';
import type { LayoutKey } from './keys';
import { listParts } from './listParts';
import { preloadLayouts } from './registry.svelte';
import { shellParts } from './shellParts';
import { threadParts } from './threadParts';

/** Lets a registry's pending loads settle (the import, then its bookkeeping). */
const preloadSettled = () => new Promise((r) => setTimeout(r));

/**
 * A registry module of the test's own: `preloadLayouts` reaches every registry made with the same
 * module, so a test's made-up registries must not meet another test's, nor the app's four.
 */
async function freshRegistry() {
	vi.resetModules();
	return import('./registry.svelte');
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('the layout registry', () => {
	it("answers Default's parts for each surface synchronously", () => {
		expect(shellParts('default')).toEqual({ Shell });
		expect(indexParts('default')).toEqual({ CategoryIndex: CategoryTable });
		expect(listParts('default')).toEqual({ ListHeading, ThreadTable, CategoryIntro });
		expect(threadParts('default')).toEqual({ ThreadView });
	});

	it("returns null while a lazily loaded layout's parts load, then the parts", async () => {
		const { surfaceRegistry } = await freshRegistry();
		const later = 'later' as LayoutKey;
		const parts = { name: 'later parts' };
		let resolve!: (p: typeof parts) => void;
		const loader = vi.fn(() => new Promise<typeof parts>((r) => (resolve = r)));
		const lookup = surfaceRegistry<typeof parts>({}, { [later]: loader } as never);

		expect(lookup(later)).toBeNull();
		expect(lookup(later)).toBeNull();
		expect(loader).toHaveBeenCalledOnce();

		resolve(parts);
		await Promise.resolve();
		flushSync();
		expect(lookup(later)).toBe(parts);
		expect(loader).toHaveBeenCalledOnce();
	});

	it('falls back to Default when a lazy layout fails to load, without an unhandled rejection', async () => {
		const { surfaceRegistry } = await freshRegistry();
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const lookup = surfaceRegistry(
			{ default: { X: 1 } },
			{
				default: async () => ({ X: 1 }),
				classic: () => Promise.reject(new Error('chunk 404')),
				saha: async () => ({ X: 1 }),
				jawab: async () => ({ X: 1 }),
				halqa: async () => ({ X: 1 })
			}
		);
		expect(lookup('classic')).toBeNull();
		await preloadSettled();
		expect(lookup('classic')).toEqual({ X: 1 });
		expect(error).toHaveBeenCalledOnce();
	});

	it('retries a failed layout on the next preload, not on a read, drawing Default meanwhile', async () => {
		const { surfaceRegistry, preloadLayouts } = await freshRegistry();
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const fallback = { X: 1 };
		const parts = { X: 2 };
		const loader = vi
			.fn<() => Promise<typeof parts>>()
			.mockRejectedValueOnce(new Error('chunk 404'))
			.mockResolvedValueOnce(parts);
		const lookup = surfaceRegistry(
			{ default: fallback },
			{ default: async () => fallback, classic: loader, saha: loader, jawab: loader, halqa: loader }
		);

		lookup('classic');
		await preloadSettled();
		expect(lookup('classic')).toBe(fallback);
		expect(lookup('classic')).toBe(fallback);
		expect(loader).toHaveBeenCalledOnce();

		const retry = preloadLayouts(['classic']);
		expect(loader).toHaveBeenCalledTimes(2);
		expect(lookup('classic')).toBe(fallback); // never null: the page drawn in Default stays
		await retry;
		expect(lookup('classic')).toBe(parts);
		expect(loader).toHaveBeenCalledTimes(2);
		expect(error).toHaveBeenCalledOnce();
	});

	it('preloadLayouts resolves once every surface of each key is ready', async () => {
		await preloadLayouts(['classic']);
		expect(shellParts('classic')).not.toBeNull();
		expect(threadParts('classic')).not.toBeNull();
		// Classic's own modules, not Default's parts standing in for a failed load (imported here,
		// as the loaders did: other tests reset the module cache)
		expect(shellParts('classic')).toBe((await import('./classic/classic-shell')).shell);
		expect(indexParts('classic')).toBe((await import('./classic/classic-index')).categoryIndex);
		expect(listParts('classic')).toBe((await import('./classic/classic-list')).list);
		expect(threadParts('classic')).toBe((await import('./classic/classic-thread')).thread);
	});

	it("preloads Saha's lazy entries (shell, list, thread; the index is Default's)", async () => {
		await preloadLayouts(['saha']);
		expect(shellParts('saha')).toBe((await import('./saha/saha-shell')).shell);
		expect(listParts('saha')).toBe((await import('./saha/saha-list')).list);
		expect(threadParts('saha')).toBe((await import('./saha/saha-thread')).thread);
		expect(indexParts('saha')).toBe(indexParts('default'));
	});

	it("preloads Jawab's lazy entries (shell, list, thread; the index is Default's)", async () => {
		await preloadLayouts(['jawab']);
		expect(shellParts('jawab')).toBe((await import('./jawab/jawab-shell')).shell);
		expect(listParts('jawab')).toBe((await import('./jawab/jawab-list')).list);
		expect(threadParts('jawab')).toBe((await import('./jawab/jawab-thread')).thread);
		expect(indexParts('jawab')).toBe(indexParts('default'));
	});

	it("preloads Halqa's lazy entries (shell, list, thread; the index is Default's)", async () => {
		await preloadLayouts(['halqa']);
		expect(shellParts('halqa')).toBe((await import('./halqa/halqa-shell')).shell);
		expect(listParts('halqa')).toBe((await import('./halqa/halqa-list')).list);
		expect(threadParts('halqa')).toBe((await import('./halqa/halqa-thread')).thread);
		expect(indexParts('halqa')).toBe(indexParts('default'));
	});

	it('preloading Default loads nothing: its parts are bundled', async () => {
		const { surfaceRegistry, preloadLayouts } = await freshRegistry();
		const loader = vi.fn(async () => ({ X: 1 }));
		const lookup = surfaceRegistry(
			{ default: { X: 1 } },
			{ default: loader, classic: loader, saha: loader, jawab: loader, halqa: loader }
		);
		await preloadLayouts(['default']);
		expect(loader).not.toHaveBeenCalled();
		expect(lookup('default')).toEqual({ X: 1 });
	});

	it("loads the surfaces that follow the forum (shell, index) only in the forum's layout", async () => {
		const { surfaceRegistry, preloadLayouts } = await freshRegistry();
		const forumSide = vi.fn(async () => ({ X: 2 }));
		const contentSide = vi.fn(async () => ({ Y: 2 }));
		const shell = surfaceRegistry(
			{ default: { X: 1 } },
			{
				default: async () => ({ X: 1 }),
				classic: forumSide,
				saha: forumSide,
				jawab: forumSide,
				halqa: forumSide
			},
			'forum'
		);
		const list = surfaceRegistry(
			{ default: { Y: 1 } },
			{
				default: async () => ({ Y: 1 }),
				classic: contentSide,
				saha: contentSide,
				jawab: contentSide,
				halqa: contentSide
			}
		);

		// a Default forum with a Classic category
		await preloadLayouts({ forum: 'default', content: ['default', 'classic'] });
		expect(forumSide).not.toHaveBeenCalled();
		expect(contentSide).toHaveBeenCalledOnce();
		expect(list('classic')).toEqual({ Y: 2 });

		// a Classic forum
		await preloadLayouts({ forum: 'classic', content: ['classic'] });
		expect(forumSide).toHaveBeenCalledOnce();
		expect(shell('classic')).toEqual({ X: 2 });
	});
});
