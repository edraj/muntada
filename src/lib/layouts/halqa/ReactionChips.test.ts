// Halqa's reaction chips: the reader's own reaction is tinted in its kind's color (a plain kind in
// the primary color), as on the shared ReactionBar.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { PostRef, Reaction } from '$lib/model/types';

const h = vi.hoisted(() => ({ reactions: new Map<string, Reaction[]>() }));

vi.mock('$lib/forum/reactions', async (actual) => {
	const real = await actual<typeof import('$lib/forum/reactions')>();
	return {
		...real,
		threadReactions: () => ({ data: h.reactions, loading: false, error: null, refresh: vi.fn() })
	};
});
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		settings: {
			features: {
				reactions: true,
				reaction_kinds: ['like', 'love', 'agree'],
				reaction_icons: { agree: 'rocket' },
				reaction_colors: { love: 'teal' }
			}
		}
	}
}));
vi.mock('$lib/state/session.svelte', () => ({ session: { user: { shortname: 'bob' } } }));

import { setupI18n } from '$lib/i18n';
import { attachmentSubpath } from '$lib/model/paths';
import ReactionChips from './ReactionChips.svelte';

const post: PostRef = { subpath: '/c/pub/general', shortname: 't1' };
let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;

beforeAll(async () => {
	await setupI18n('en');
	h.reactions = new Map([
		[
			attachmentSubpath(post),
			[
				{ owner: 'bob', kind: 'love' },
				{ owner: 'ann', kind: 'like' },
				{ owner: 'bob', kind: 'agree' }
			]
		]
	]);
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('Halqa ReactionChips', () => {
	it('tints the reader’s own reaction in its color, a plain kind in the primary color', () => {
		target = document.createElement('div');
		document.body.append(target);
		comp = mount(ReactionChips, { target, props: { post } });
		flushSync();
		const [like, love, agree] = target.querySelectorAll('li');
		const style = (el: Element) => el.getAttribute('style')?.replace(/\s/g, '');
		expect(love.getAttribute('class')).toContain('reaction-color');
		expect(style(love)).toContain('--reaction-light:#008779');
		expect(like.getAttribute('class')).toContain('border-border');
		expect(like.getAttribute('style')).toBeNull();
		// someone else's like still draws its blue icon
		expect(style(like.querySelector('svg')!)).toContain('--reaction-light:#0065da');
		expect(agree.getAttribute('class')).toContain('border-primary');
		expect(agree.getAttribute('style')).toBeNull();
	});
});
