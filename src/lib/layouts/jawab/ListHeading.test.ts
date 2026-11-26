// Jawab's list heading (spec §7.2): "All questions" over the Questions list (Latest, wherever it
// lives), and "N questions · S% solved" only there and on a category page, not on Following or
// Top this week.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Category } from '$lib/model/types';

const h = vi.hoisted(() => ({
	path: '/',
	home: 'latest' as 'latest' | 'top' | 'categories',
	countsRead: vi.fn()
}));

vi.mock('$app/state', () => ({
	page: {
		get url() {
			return new URL(`http://x.test${h.path}`);
		}
	}
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		get settings() {
			return {
				home: { default_view: h.home },
				post_types: [{ key: 'question', qa: true }]
			};
		},
		visibleCategories: () => [
			{ key: 'help', parent: null, name: { en: 'Help' }, tier: 'pub', color: '' }
		]
	}
}));
vi.mock('$lib/state/session.svelte', () => ({
	session: { isMember: true, access: { scopes: ['/c/pub'] } }
}));
vi.mock('$lib/forum/qaCounts', async (actual) => ({
	...(await actual<typeof import('$lib/forum/qaCounts')>()),
	cachedQaCategoryCounts: () => {
		h.countsRead();
		return { data: new Map([['help', { questions: 4, solved: 1 }]]), loading: false, error: null };
	}
}));

import { setupI18n } from '$lib/i18n';
import { addJawabMessages } from '$lib/i18n/jawab';
import ListHeading from './ListHeading.svelte';

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
function render(props: { title: string; category: Category | null }) {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ListHeading, { target, props: { ...props, newHref: null } });
	flushSync();
}
const heading = () => target.querySelector('h1')!.textContent?.trim();
const counts = () => target.querySelector('[data-testid="jawab-counts"]');

beforeAll(async () => {
	await setupI18n('en');
	addJawabMessages();
});
beforeEach(() => {
	h.path = '/';
	h.home = 'latest';
	h.countsRead.mockClear();
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe("Jawab's ListHeading", () => {
	it('titles the home list "All questions" and shows its counts', () => {
		render({ title: 'Latest', category: null });
		expect(heading()).toBe('All questions');
		expect(counts()?.textContent).toMatch(/4 questions\s+·\s+25% solved/);
	});

	it('does the same for Latest at /latest when the home page shows Top', () => {
		h.home = 'top';
		h.path = '/latest';
		render({ title: 'Latest', category: null });
		expect(heading()).toBe('All questions');
		expect(counts()).not.toBeNull();
	});

	it('keeps the title and shows no counts on Top this week or Following', () => {
		for (const [path, title] of [
			['/top', 'Top this week'],
			['/following', 'Following']
		]) {
			h.path = path;
			render({ title, category: null });
			expect(heading()).toBe(title);
			expect(counts()).toBeNull();
			unmount(comp!);
			comp = null;
			target.remove();
		}
		expect(h.countsRead).not.toHaveBeenCalled();
	});

	it("shows a category page's own name and counts", () => {
		h.path = '/c/help';
		const help = {
			key: 'help',
			parent: null,
			name: { en: 'Help' },
			tier: 'pub',
			color: ''
		} as unknown as Category;
		render({ title: 'Help', category: help });
		expect(heading()).toBe('Help');
		expect(counts()?.textContent).toMatch(/4 questions/);
	});
});
