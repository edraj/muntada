// Jawab's vote column: the helpful count counts the forum's helpful kind only, the button toggles
// that reaction on the post (aria-pressed says whether you voted), Follow sits under it for the
// opening post, and with reactions off only Follow is left. Visitors see the count, no buttons.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { PostRef, Reaction, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	reactions: new Map<string, Reaction[]>(),
	setReaction: vi.fn(async () => {}),
	refresh: vi.fn(async () => {}),
	settings: null as { features: Record<string, unknown> } | null,
	user: null as { shortname: string } | null,
	canInteract: true,
	refetchNow: vi.fn(),
	invalidate: vi.fn()
}));

// the cache, with the calls a vote makes recorded
vi.mock('$lib/state/cache.svelte', async (actual) => ({
	...(await actual<typeof import('$lib/state/cache.svelte')>()),
	refetchNow: h.refetchNow,
	invalidate: h.invalidate
}));

vi.mock('$lib/forum/reactions', async (actual) => {
	const real = await actual<typeof import('$lib/forum/reactions')>();
	return {
		...real,
		threadReactions: () => ({
			get data() {
				return h.reactions;
			},
			loading: false,
			error: null,
			refresh: h.refresh
		}),
		setReaction: h.setReaction
	};
});
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		get settings() {
			return h.settings;
		}
	}
}));
vi.mock('$lib/state/session.svelte', () => ({
	session: {
		get user() {
			return h.user;
		},
		access: { canInteract: () => h.canInteract }
	}
}));

import { setupI18n } from '$lib/i18n';
import { addJawabMessages } from '$lib/i18n/jawab';
import { attachmentSubpath } from '$lib/model/paths';
import HelpfulVote from './HelpfulVote.svelte';

const thread = {
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	owner: 'ann',
	body: { deleted: false }
} as unknown as Thread;
const reply: PostRef = { subpath: '/c/pub/general/t1', shortname: 'r1' };

const settings = (reactions: boolean) => ({
	features: {
		reactions,
		reaction_kinds: ['like', 'insightful'],
		helpful_kind: 'insightful',
		follow_alerts: false
	}
});

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
function render(props: Record<string, unknown>) {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(HelpfulVote, { target, props: { thread, post: reply, ...props } as never });
	flushSync();
}
const vote = () => target.querySelector<HTMLButtonElement>('[data-testid="jawab-vote"]');
const follows = () => target.querySelectorAll('button[aria-keyshortcuts="f"]');

beforeAll(async () => {
	await setupI18n('en');
	addJawabMessages();
});
beforeEach(() => {
	h.settings = settings(true);
	h.user = { shortname: 'bob' };
	h.canInteract = true;
	h.setReaction.mockClear();
	h.refetchNow.mockClear();
	h.invalidate.mockClear();
	h.refresh.mockClear();
	h.reactions = new Map([
		[
			attachmentSubpath(reply),
			[
				{ owner: 'ann', kind: 'insightful' },
				{ owner: 'cy', kind: 'insightful' },
				{ owner: 'dee', kind: 'like' }
			]
		]
	]);
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('HelpfulVote', () => {
	it('counts the helpful kind only', () => {
		render({});
		expect(target.querySelector('[data-testid="jawab-votes-count"]')?.textContent).toBe('2');
		expect(vote()?.getAttribute('aria-label')).toBe('Helpful, 2 votes');
	});

	it('says whether you voted', () => {
		render({});
		expect(vote()?.getAttribute('aria-pressed')).toBe('false');
		unmount(comp!);
		comp = null;
		target.remove();
		h.reactions.get(attachmentSubpath(reply))!.push({ owner: 'bob', kind: 'insightful' });
		render({});
		expect(vote()?.getAttribute('aria-pressed')).toBe('true');
		expect(vote()?.getAttribute('aria-label')).toBe('Helpful, 3 votes');
	});

	it('toggles the helpful reaction on the post', async () => {
		render({});
		vote()!.click();
		flushSync();
		expect(h.setReaction).toHaveBeenCalledWith(reply, 'insightful', true);
		// shown at once, while it saves
		expect(vote()?.getAttribute('aria-pressed')).toBe('true');
		await vi.waitFor(() => expect(h.refresh).toHaveBeenCalled());
		// the thread's reactions entry only: nothing else of the thread is read again
		expect(h.invalidate).not.toHaveBeenCalled();
		expect(h.refetchNow).not.toHaveBeenCalled();
	});

	it("refetches the list's helpful count after a vote on the question", async () => {
		render({ post: thread.ref });
		vote()!.click();
		flushSync();
		expect(h.setReaction).toHaveBeenCalledWith(thread.ref, 'insightful', true);
		await vi.waitFor(() =>
			expect(h.refetchNow).toHaveBeenCalledWith('card-reactions:/c/pub/general/t1')
		);
		expect(h.refresh).toHaveBeenCalled();
		expect(h.invalidate).not.toHaveBeenCalled();
	});

	it('keeps only Follow with reactions off', () => {
		h.settings = settings(false);
		const follow = { following: false, busy: false, ontoggle: vi.fn() };
		render({ follow });
		expect(vote()).toBeNull();
		expect(target.querySelector('[data-testid="jawab-votes-count"]')).toBeNull();
		expect(follows()).toHaveLength(1);
		expect(target.querySelectorAll('button')).toHaveLength(1);
	});

	it('draws Follow under the vote when given one', () => {
		const follow = { following: false, busy: false, ontoggle: vi.fn() };
		render({ follow });
		expect(vote()).not.toBeNull();
		expect(follows()).toHaveLength(1);
	});

	it('shows visitors the count and no buttons', () => {
		h.user = null;
		render({});
		expect(target.querySelectorAll('button')).toHaveLength(0);
		expect(target.querySelector('[data-testid="jawab-votes-count"]')?.textContent).toBe('2');
		expect(target.textContent).toContain('Helpful');
	});

	it('shows no vote on a deleted post', () => {
		render({ deleted: true });
		expect(vote()).toBeNull();
		expect(target.querySelector('[data-testid="jawab-votes-count"]')).toBeNull();
	});

	it('falls back to the normalized kind when the chosen one was removed', () => {
		h.settings = {
			features: {
				reactions: true,
				reaction_kinds: ['like', 'thanks'],
				helpful_kind: 'insightful',
				follow_alerts: false
			}
		};
		render({});
		// the first listed kind ('insightful' isn't listed any more): one 'like' on the post
		expect(target.querySelector('[data-testid="jawab-votes-count"]')?.textContent).toBe('1');
		vote()!.click();
		expect(h.setReaction).toHaveBeenCalledWith(reply, 'like', true);
	});
});
