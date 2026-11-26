// Jawab's thread-page column: the category's "N questions · S% solved", and the related
// questions, each a link to its thread with its answers when it is a question (one answers entry
// for them all), none for a discussion; no card when nothing is related.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Category, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	related: null as { data: Thread[] | undefined; loading: boolean; error: Error | null } | null,
	answersFor: vi.fn()
}));

vi.mock('./related', () => ({ relatedQuestions: () => h.related }));
vi.mock('$lib/forum/qaCounts', async (actual) => ({
	...(await actual<typeof import('$lib/forum/qaCounts')>()),
	cachedQaCategoryCounts: () => ({
		data: new Map([['qa', { questions: 8, solved: 6 }]]),
		loading: false,
		error: null
	}),
	cachedMainReplyCounts: (threads: Thread[]) => {
		h.answersFor(threads.map((t) => t.shortname));
		return { data: new Map([['/c/pub/qa/q1', 3]]), loading: false, error: null };
	}
}));
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		settings: {
			post_types: [
				{ key: 'question', qa: true },
				{ key: 'discussion', qa: false }
			]
		},
		postTypesFor: () => [{ key: 'question', qa: true }],
		visibleCategories: () => [{ key: 'qa', parent: null }]
	}
}));
vi.mock('$lib/state/session.svelte', () => ({ session: { access: { scopes: ['/c/pub'] } } }));

import { setupI18n } from '$lib/i18n';
import { addJawabMessages } from '$lib/i18n/jawab';
import ThreadSide from './ThreadSide.svelte';

const cat = {
	key: 'qa',
	name: { en: 'Q&A' },
	description: {},
	color: '',
	parent: null,
	post_types: ['question'],
	tier: 'pub'
} as unknown as Category;
const t = (n: string, postType: string, title: string, category = 'qa') =>
	({
		ref: { subpath: `/c/pub/${category}`, shortname: n },
		shortname: n,
		category,
		postType,
		body: { title }
	}) as unknown as Thread;
const self = t('t1', 'question', 'How do I bake bread?');

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
function render() {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ThreadSide, { target, props: { cat, thread: self } });
	flushSync();
}

beforeAll(async () => {
	await setupI18n('en');
	addJawabMessages();
});
beforeEach(() => h.answersFor.mockClear());
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe("Jawab's ThreadSide", () => {
	it("shows the category's questions and solved share", () => {
		h.related = null;
		render();
		const counts = target.querySelector('[data-testid="jawab-side-counts"]')?.textContent ?? '';
		expect(counts.replace(/\s+/g, ' ').trim()).toBe('8 questions · 75% solved');
	});

	it('lists the related threads, with answers for a question only', () => {
		h.related = {
			data: [
				t('q1', 'question', 'Bread rises too slowly'),
				t('d1', 'discussion', 'Bread machines', 'general')
			],
			loading: false,
			error: null
		};
		render();
		const links = [
			...target.querySelectorAll<HTMLAnchorElement>('[data-testid="jawab-related"] a')
		];
		expect(links.map((a) => a.getAttribute('href'))).toEqual(['/t/qa/q1', '/t/general/d1']);
		expect(links[0].textContent).toContain('Bread rises too slowly');
		expect(links[0].textContent).toContain('3 answers');
		expect(links[1].textContent).not.toMatch(/answer|repl/);
		expect(h.answersFor).toHaveBeenCalledWith(['q1']);
	});

	it('shows no card when nothing is related, or the title has no word to look for', () => {
		h.related = { data: [], loading: false, error: null };
		render();
		expect(target.querySelector('[data-testid="jawab-related"]')).toBeNull();
		unmount(comp!);
		comp = null;
		target.remove();
		h.related = null;
		render();
		expect(target.querySelector('[data-testid="jawab-related"]')).toBeNull();
	});
});
