// A Saha card's top reaction: the reader's own is a soft pill in its kind's color (a plain kind
// keeps the primary icon); someone else's is the plain icon and count.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Reaction, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ reactions: [] as Reaction[] }));

vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	hasToken: () => false
}));
vi.mock('../cardData', () => ({
	cardReactions: () => ({ data: h.reactions, loading: false, error: null }),
	followRecords: () => ({ data: [], loading: false, error: null })
}));
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		settings: {
			features: {
				reactions: true,
				reaction_kinds: ['like', 'agree'],
				reaction_icons: { agree: 'rocket' },
				reaction_colors: { like: 'blue', agree: 'plain' }
			}
		},
		category: () => null
	}
}));
vi.mock('$lib/state/session.svelte', () => ({
	session: { isMember: true, user: { shortname: 'bob' }, access: { canInteract: () => true } }
}));

import { loadConfig } from '$lib/config';
import { setupI18n } from '$lib/i18n';
import SahaCard from './SahaCard.svelte';

const now = new Date('2026-11-17T12:00:00Z');
const thread = {
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'ann',
	createdAt: now,
	updatedAt: now,
	body: { title: 'Hello', body: 'hi', accepted_reply: null }
} as unknown as Thread;
const view = {
	bold: false,
	replies: 1,
	newReplies: null,
	pinned: false,
	solved: false,
	closed: false,
	duplicate: false,
	excerpt: 'hi',
	picture: null,
	extra: null
};

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;

function topReactionSpan(reactions: Reaction[]): HTMLElement {
	h.reactions = reactions;
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(SahaCard, {
		target,
		props: { item: { thread, stats: { replies: 1, lastActivity: now } }, view, showCategory: false }
	});
	flushSync();
	const span = target.querySelector<HTMLElement>('span[title]:has(svg)');
	if (!span) throw new Error('no top reaction');
	return span;
}

beforeAll(async () => {
	await loadConfig((async () => ({
		ok: true,
		json: async () => ({ dmartUrl: 'http://dm.test:8383', space: 's' })
	})) as unknown as typeof fetch);
	await setupI18n('en');
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('SahaCard top reaction', () => {
	it('marks the reader’s own colored reaction with a pill in its color', () => {
		const span = topReactionSpan([
			{ owner: 'bob', kind: 'like' },
			{ owner: 'ann', kind: 'like' }
		]);
		expect(span.getAttribute('class')).toContain('reaction-color');
		expect(span.getAttribute('class')).toContain('bg-(--reaction)/10');
		expect(span.getAttribute('style')?.replace(/\s/g, '')).toContain('--reaction-light:#0065da');
	});

	it('leaves someone else’s top reaction without a pill', () => {
		const span = topReactionSpan([{ owner: 'ann', kind: 'like' }]);
		expect(span.getAttribute('class')).not.toContain('reaction-color');
		expect(span.getAttribute('style')).toBeNull();
	});

	it('marks the reader’s own plain reaction with the primary icon', () => {
		const span = topReactionSpan([{ owner: 'bob', kind: 'agree' }]);
		expect(span.getAttribute('style')).toBeNull();
		expect(span.querySelector('svg')?.getAttribute('class')).toContain('text-primary');
	});
});
