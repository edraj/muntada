// The front layout: which layout its first render draws, and what its onNavigate hook preloads.
// The shell parts are stubs that record each mount (Classic's apart from Default's), the forum is
// a plain object, and $app/navigation hands over the hooks the layout registers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import type { OnNavigate } from '@sveltejs/kit';
import { defaultSettings } from '$lib/model/defaults';
import type { Category, ForumSettings } from '$lib/model/types';

const h = vi.hoisted(() => ({
	forum: { settings: null as ForumSettings | null, categories: [] as Category[] },
	/** The shells mounted, in order, by layout. */
	shells: [] as string[],
	onNavigate: null as ((nav: OnNavigate) => unknown) | null,
	preloadLayouts: vi.fn<(layouts: unknown) => Promise<void>>(async () => {})
}));

vi.mock('$app/navigation', () => ({
	afterNavigate: vi.fn(),
	goto: vi.fn(),
	onNavigate: (fn: (nav: OnNavigate) => unknown) => {
		h.onNavigate = fn;
	}
}));
vi.mock('$app/state', () => ({ page: { url: new URL('http://forum.test/') } }));
vi.mock('$lib/components/post/memberParts.svelte', () => ({ loadPartsFor: vi.fn() }));
vi.mock('$lib/components/shell/ShortcutsOverlay.svelte', () => ({ default: () => {} }));
vi.mock('$lib/forum/lists', () => ({
	activeToday: vi.fn(),
	COUNTS_MAX_AGE_MS: 1,
	COUNTS_MIN_INTERVAL_MS: 1
}));
vi.mock('$lib/keyboard.svelte', () => ({
	shortcutHelp: { open: false },
	useShortcuts: () => () => {}
}));
vi.mock('$lib/layouts/registry.svelte', async (real) => ({
	...(await real<typeof import('$lib/layouts/registry.svelte')>()),
	preloadLayouts: h.preloadLayouts
}));
vi.mock('$lib/layouts/shellParts', async () => {
	// A real component that renders its children, behind a wrapper that records the mount.
	const { default: Frame } = await import('$lib/components/ui/card/card.svelte');
	const frame = Frame as unknown as (anchor: unknown, props: unknown) => unknown;
	const shell = (name: string) => ({
		Shell: (anchor: unknown, props: unknown) => {
			h.shells.push(name);
			return frame(anchor, props);
		}
	});
	const parts = { default: shell('default'), classic: shell('classic') };
	return { shellParts: (key: 'default' | 'classic') => parts[key] };
});
vi.mock('$lib/state/cache.svelte', () => ({ cached: vi.fn() }));
vi.mock('$lib/state/forum.svelte', () => ({ forum: h.forum }));
vi.mock('$lib/state/session.svelte', () => ({
	session: { access: { scopes: [] }, isMember: false }
}));

import { pageLayout, snapshotLayout } from '$lib/layouts/current.svelte';
import { layoutsForPage } from '$lib/layouts/resolve';
import FrontLayout from './+layout.svelte';

const settings = (layout: 'default' | 'classic'): ForumSettings => ({
	...defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' }),
	layout
});
const cat = (key: string, layout: Category['layout'] = null): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	section: null,
	layout
});

/** The layout the page saw each time it rendered. */
let pageSaw: string[] = [];
let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;

function render(): void {
	target = document.createElement('div');
	document.body.append(target);
	const children = createRawSnippet(() => ({
		render: () => {
			pageSaw.push(pageLayout.forum);
			return '<p data-testid="page">page</p>';
		}
	}));
	comp = mount(FrontLayout, { target, props: { children } as never });
	flushSync();
}

const nav = (from: string | null, to: string, route: string | null, params = {}) =>
	({
		from: from ? { url: new URL(from, 'http://forum.test') } : null,
		to: { url: new URL(to, 'http://forum.test'), route: { id: route }, params }
	}) as unknown as OnNavigate;

beforeEach(() => {
	h.shells = [];
	pageSaw = [];
	h.preloadLayouts.mockClear();
	h.forum.categories = [];
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
	vi.useRealTimers();
});

describe('the front layout', () => {
	it("draws a Classic forum's first render in Classic, never Default's shell first", () => {
		snapshotLayout(null, []); // the module's initial snapshot: Default
		h.forum.settings = settings('classic');
		render();
		expect(h.shells).toEqual(['classic']);
		expect(pageSaw).toEqual(['classic']);
		expect(target.querySelector('[data-testid="page"]')).not.toBeNull();
	});

	it('arriving after a live switch back to Default (from /admin, say) draws Default first', () => {
		snapshotLayout(settings('classic'), []); // an earlier visit's snapshot
		h.forum.settings = settings('default');
		render();
		expect(h.shells).toEqual(['default']);
		expect(pageSaw).toEqual(['default']);
	});
});

describe("the front layout's onNavigate", () => {
	beforeEach(() => {
		h.forum.settings = settings('default');
		h.forum.categories = [cat('q', 'classic'), cat('r')];
		render();
		h.preloadLayouts.mockClear();
	});

	it("preloads a category page's and a thread's layouts, from the live settings and categories", async () => {
		await h.onNavigate!(nav('/', '/c/q', '/(front)/c/[cat]', { cat: 'q' }));
		await h.onNavigate!(
			nav('/c/q', '/t/q/x', '/(front)/t/[cat]/[thread]', { cat: 'q', thread: 'x' })
		);
		await h.onNavigate!(nav('/t/q/x', '/', '/(front)'));
		const forClassicQ = layoutsForPage(h.forum.settings, 'q', h.forum.categories);
		expect(forClassicQ.content).toContain('classic');
		expect(h.preloadLayouts.mock.calls).toEqual([
			[forClassicQ],
			[forClassicQ],
			[layoutsForPage(h.forum.settings, null, h.forum.categories)]
		]);
	});

	it('leaves a page that stays put alone (a ?page=, a timeline jump)', () => {
		expect(
			h.onNavigate!(nav('/t/q/x', '/t/q/x?page=2', '/(front)/t/[cat]/[thread]'))
		).toBeUndefined();
		expect(h.preloadLayouts).not.toHaveBeenCalled();
	});

	it('does nothing for a destination outside the public pages', () => {
		expect(h.onNavigate!(nav('/', '/admin', '/admin'))).toBeUndefined();
		expect(h.onNavigate!(nav('/', '/nowhere', null))).toBeUndefined();
		expect(h.preloadLayouts).not.toHaveBeenCalled();
	});

	it('lets the navigation go after 4 s when a layout chunk stalls', async () => {
		vi.useFakeTimers();
		h.preloadLayouts.mockImplementationOnce(() => new Promise<void>(() => {}));
		let done = false;
		const waiting = Promise.resolve(
			h.onNavigate!(nav('/', '/c/q', '/(front)/c/[cat]', { cat: 'q' }))
		);
		void waiting.then(() => (done = true));
		await vi.advanceTimersByTimeAsync(3_999);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(done).toBe(true);
	});
});
