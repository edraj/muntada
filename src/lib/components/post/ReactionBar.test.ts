// ReactionBar's `omit`: the kinds a layout draws elsewhere (Jawab's helpful vote) get no chip here;
// every other kind keeps its chip, and without `omit` every kind shows, as before.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { PostRef, Reaction } from '$lib/model/types';

const h = vi.hoisted(() => ({
	reactions: new Map<string, Reaction[]>()
}));

vi.mock('$lib/forum/reactions', async (actual) => {
	const real = await actual<typeof import('$lib/forum/reactions')>();
	return {
		...real,
		threadReactions: () => ({ data: h.reactions, loading: false, error: null, refresh: vi.fn() }),
		setReaction: vi.fn()
	};
});
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		settings: {
			features: {
				reactions: true,
				reaction_kinds: ['like', 'insightful', 'thanks', 'agree'],
				reaction_icons: { agree: 'rocket' },
				reaction_colors: { thanks: 'plain' }
			}
		}
	}
}));
vi.mock('$lib/state/session.svelte', () => ({
	session: { user: { shortname: 'bob' }, access: { canInteract: () => true } }
}));

import { setupI18n } from '$lib/i18n';
import { attachmentSubpath } from '$lib/model/paths';
import ReactionBar from './ReactionBar.svelte';

const post: PostRef = { subpath: '/c/pub/general', shortname: 't1' };

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
function render(props: Record<string, unknown>) {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ReactionBar, {
		target,
		props: { post, category: { tier: 'pub', key: 'general' }, ...props } as never
	});
	flushSync();
}
/** The chips' kinds, by their accessible names ("Like, 2"). */
const chips = () =>
	[...target.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? '');

beforeAll(async () => {
	await setupI18n('en');
	h.reactions = new Map([
		[
			attachmentSubpath(post),
			[
				{ owner: 'ann', kind: 'like' },
				{ owner: 'cy', kind: 'insightful' }
			]
		]
	]);
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('ReactionBar', () => {
	it('draws a chip for every kind without `omit`', () => {
		render({});
		expect(chips()).toEqual(['Like, 1', 'Insightful, 1', 'Thanks, 0', 'agree, 0']);
	});

	it('leaves out the omitted kinds and keeps the others', () => {
		render({ omit: ['insightful'] });
		expect(chips()).toEqual(['Like, 1', 'Thanks, 0', 'agree, 0']);
	});

	it('draws each kind as its icon, a custom kind as the one it was given, never as text', () => {
		render({});
		const buttons = [...target.querySelectorAll('button')];
		for (const b of buttons)
			expect(b.querySelector('svg'), b.getAttribute('aria-label') ?? '').not.toBeNull();
		expect(buttons[0].querySelector('svg')?.getAttribute('class')).toContain('lucide-thumbs-up');
		expect(buttons[3].querySelector('svg')?.getAttribute('class')).toContain('lucide-rocket');
		expect(buttons[3].textContent?.trim()).toBe('');
	});

	it('draws each icon in its kind’s color, a plain kind in the text color', () => {
		render({});
		const icon = (i: number) => target.querySelectorAll('button')[i].querySelector('svg');
		const style = (i: number) => icon(i)?.getAttribute('style')?.replace(/\s/g, '');
		// Like: its default blue, as both shades for the theme to pick from
		expect(icon(0)?.getAttribute('class')).toContain('reaction-color');
		expect(style(0)).toContain('--reaction-light:#0065da');
		expect(style(0)).toContain('--reaction-dark:#68a5ff');
		expect(style(0)).toContain('color:var(--reaction)');
		// Thanks set to plain, and a custom kind without a color: no color of their own
		expect(icon(2)?.getAttribute('style')).toBeNull();
		expect(icon(3)?.getAttribute('style')).toBeNull();
	});

	it('tints your own reaction’s chip in its kind’s color; a plain kind’s in the primary color', () => {
		const before = h.reactions;
		h.reactions = new Map([
			[
				attachmentSubpath(post),
				[
					{ owner: 'bob', kind: 'like' },
					{ owner: 'bob', kind: 'agree' }
				]
			]
		]);
		try {
			render({});
			const [like, , , agree] = target.querySelectorAll('button');
			expect(like.getAttribute('aria-pressed')).toBe('true');
			expect(like.getAttribute('class')).toContain('reaction-color');
			expect(like.getAttribute('class')).toContain('border-(--reaction)');
			expect(like.getAttribute('style')?.replace(/\s/g, '')).toContain('--reaction-light:#0065da');
			expect(agree.getAttribute('aria-pressed')).toBe('true');
			expect(agree.getAttribute('class')).toContain('border-primary');
			expect(agree.getAttribute('style')).toBeNull();
		} finally {
			h.reactions = before;
		}
	});
});
