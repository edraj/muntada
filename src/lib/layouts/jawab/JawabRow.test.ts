// Jawab's question row: the answers box (accepted tick, "N answers", "N replies" on a thread that
// isn't a question) and the helpful count, which reads nothing before its row is in view.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount, type Component } from 'svelte';
import type { TableItem } from '$lib/components/lists/rowView';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	stub: () => ({ default: () => {} }),
	settings: { features: { reactions: true, helpful_kind: 'like', reaction_kinds: ['like'] } } as {
		features: Record<string, unknown>;
	} | null,
	reactionsRead: vi.fn(),
	io: [] as { cb: (e: { isIntersecting: boolean }[]) => void }[]
}));

vi.mock('$lib/components/forum/Avatar.svelte', h.stub);
vi.mock('$lib/components/forum/UserLink.svelte', h.stub);
vi.mock('$lib/components/forum/CategoryChip.svelte', h.stub);
vi.mock('$lib/forum/settings', () => ({
	helpfulKindOf: (s: { features: { reactions: boolean } } | null) =>
		s?.features.reactions ? 'like' : null
}));
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		get settings() {
			return h.settings;
		},
		category: () => undefined
	}
}));
vi.mock('../cardData', () => ({
	cardReactions: (t: Thread) => {
		h.reactionsRead(t.shortname);
		return {
			data: [
				{ owner: 'a', kind: 'like' },
				{ owner: 'b', kind: 'like' },
				{ owner: 'c', kind: 'wow' }
			],
			loading: false,
			error: null
		};
	}
}));

import { setupI18n } from '$lib/i18n';
import { addJawabMessages } from '$lib/i18n/jawab';
import HelpfulCount from './HelpfulCount.svelte';
import JawabRow from './JawabRow.svelte';

const thread = (accepted: string | null) =>
	({
		uuid: 'u1',
		ref: { subpath: '/c/pub/general', shortname: 't1' },
		shortname: 't1',
		tier: 'pub',
		category: 'general',
		postType: 'question',
		owner: 'ann',
		createdAt: new Date('2026-01-01T00:00:00Z'),
		updatedAt: new Date('2026-01-01T00:00:00Z'),
		body: {
			title: 'How do I do it?',
			body: 'text',
			tags: [],
			pinned: false,
			locked: false,
			deleted: false,
			accepted_reply: accepted,
			poll: null,
			fields: {}
		}
	}) as unknown as Thread;
const item = (accepted: string | null, replies: number): TableItem => ({
	thread: thread(accepted),
	stats: { replies, lastActivity: new Date('2026-01-02T00:00:00Z'), posters: ['bob'] }
});
const ctx = { now: new Date('2026-01-03T00:00:00Z'), joinedAt: null };

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
function render(C: unknown, props: Record<string, unknown>) {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(C as Component<Record<string, unknown>>, { target, props });
	flushSync();
}

class FakeIO {
	cb: (e: { isIntersecting: boolean }[]) => void;
	constructor(cb: FakeIO['cb']) {
		this.cb = cb;
		h.io.push(this);
	}
	observe() {}
	disconnect() {}
}

beforeAll(async () => {
	await setupI18n('en');
	addJawabMessages();
});
beforeEach(() => {
	h.io = [];
	h.reactionsRead.mockClear();
	vi.stubGlobal('IntersectionObserver', FakeIO);
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
	vi.unstubAllGlobals();
});

describe('JawabRow', () => {
	it('shows the tick and "N answers" on an accepted question', () => {
		render(JawabRow, { item: item('r2', 3), ctx, qa: true, answers: 2 });
		const row = target.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
		const box = row.querySelector<HTMLElement>('[data-box]')!;
		expect(box.dataset.box).toBe('accepted');
		expect(box.querySelector('svg')).not.toBeNull();
		expect(box.textContent).toContain('2 answers');
		expect(row.textContent).toContain('Accepted answer');
	});

	it('is neutral, without a number, while a questions answers are unknown', () => {
		render(JawabRow, { item: item(null, 5), ctx, qa: true, answers: null });
		const box = target.querySelector<HTMLElement>('[data-box]')!;
		expect(box.dataset.box).toBe('pending');
		expect(box.textContent).not.toMatch(/\d/);
		expect(box.textContent).toContain('Counting answers');
	});

	it('says "replies" on a thread that is not a question', () => {
		render(JawabRow, { item: item(null, 4), ctx, qa: false, answers: null });
		const box = target.querySelector<HTMLElement>('[data-box]')!;
		expect(box.dataset.box).toBe('plain');
		expect(box.textContent).toContain('4 replies');
		expect(box.textContent).not.toContain('answers');
	});

	it('never says "answered" beside 0 answers: comments only read "replied"', () => {
		render(JawabRow, { item: item(null, 2), ctx, qa: true, answers: 0, poster: 'cy' });
		const row = target.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
		expect(row.querySelector<HTMLElement>('[data-box]')!.textContent).toContain('0 answers');
		expect(row.textContent).toContain('replied');
		expect(row.textContent).not.toContain('answered');
	});

	it('says "answered" when every reply is an answer', () => {
		render(JawabRow, { item: item(null, 2), ctx, qa: true, answers: 2, poster: 'cy' });
		expect(target.textContent).toContain('answered');
	});

	it('shows the time alone ("Active") until the newest reply\'s author is known', () => {
		// two names in dmart's posters, in no set order: neither is known to be the newest's
		const two = item(null, 2);
		two.stats.posters = ['bob', 'cy'];
		render(JawabRow, { item: two, ctx, qa: true, answers: 2 });
		const line = target.querySelector('time')!.parentElement!;
		expect(line.textContent?.trim()).toMatch(/^Active\s/);
		expect(line.textContent).not.toMatch(/answered|replied/);
	});

	it('draws the below snippet under the text, above the title link', () => {
		const below = createRawSnippet((_item: () => TableItem, i: () => number) => ({
			render: () => `<p data-testid="below">hit ${i()}</p>`
		}));
		render(JawabRow, { item: item(null, 0), ctx, qa: true, answers: 0, below, index: 4 });
		const hit = target.querySelector<HTMLElement>('[data-testid="below"]')!;
		expect(hit.textContent).toBe('hit 4');
		expect(hit.parentElement!.className).toMatch(/\brelative\b.*\bz-10\b/);
	});

	it('links the title to the thread and marks the focused row', () => {
		render(JawabRow, { item: item(null, 0), ctx, qa: true, answers: 0, focused: true });
		const row = target.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
		expect(row.getAttribute('aria-current')).toBe('true');
		expect(row.querySelector('a')?.getAttribute('href')).toContain('/t/general/t1');
		expect(row.querySelector<HTMLElement>('[data-box]')!.dataset.box).toBe('none');
	});
});

describe('HelpfulCount', () => {
	it('reads and shows nothing before its element enters the view, then the helpful kind only', () => {
		render(HelpfulCount, { thread: thread(null) });
		expect(h.reactionsRead).not.toHaveBeenCalled();
		expect(target.textContent?.trim()).toBe('');
		h.io[0].cb([{ isIntersecting: true }]);
		flushSync();
		expect(h.reactionsRead).toHaveBeenCalledWith('t1');
		expect(target.textContent).toContain('2');
	});

	it('shows nothing when reactions are off', () => {
		h.settings = { features: { reactions: false } };
		render(HelpfulCount, { thread: thread(null) });
		expect(h.io).toHaveLength(0);
		expect(target.children).toHaveLength(0);
		h.settings = { features: { reactions: true } };
	});
});
