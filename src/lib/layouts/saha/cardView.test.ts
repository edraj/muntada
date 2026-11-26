import { describe, expect, it, beforeAll, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import type { Poll, PollVote, Thread } from '$lib/model/types';
import type { TableItem } from '$lib/components/lists/rowView';
import { loadConfig } from '$lib/config';
import { mediaSrc } from '$lib/markdown';
import { cardView, firstPicture, pollShares, topReaction } from './cardView';

beforeAll(async () => {
	await loadConfig((async () => ({
		ok: true,
		json: async () => ({ dmartUrl: 'http://dm.test:8383', space: 's' })
	})) as unknown as typeof fetch);
});

const now = new Date('2026-11-17T12:00:00Z');
const ctx = { now, joinedAt: null, qa: false };
const poll: Poll = {
	question: 'q',
	options: [
		{ key: 'a', label: 'A' },
		{ key: 'b', label: 'B' },
		{ key: 'c', label: 'C' }
	],
	multiple: false,
	closes_at: null
};
const item = (body: Partial<Thread['body']>): TableItem => ({
	thread: {
		createdAt: now,
		body: { title: 't', body: 'hi', accepted_reply: null, ...body }
	} as Thread,
	stats: { replies: 1, lastActivity: now }
});
const votes = (spec: Record<string, string[]>): PollVote[] =>
	Object.entries(spec).flatMap(([opt, owners]) =>
		owners.map((o) => ({ owner: o, options: [opt] }))
	);
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe('cardView excerpt', () => {
	it('strips markdown and caps at 220 characters', () => {
		const v = cardView(item({ body: '**bold** [link](http://x) ' + 'word '.repeat(100) }), ctx);
		expect(v.excerpt.startsWith('bold link word')).toBe(true);
		expect(v.excerpt).not.toContain('*');
		expect(v.excerpt.length).toBeLessThanOrEqual(220);
	});
});

describe('cardView extra', () => {
	const withPoll = { poll, accepted_reply: 'r1' };
	it('a solved Q&A thread with a poll gives answer', () => {
		expect(cardView(item(withPoll), { ...ctx, qa: true }).extra).toBe('answer');
	});
	it('a poll gives poll', () => {
		expect(cardView(item(withPoll), ctx).extra).toBe('poll');
	});
	it('neither gives null', () => {
		expect(cardView(item({}), ctx).extra).toBeNull();
	});
});

describe('firstPicture', () => {
	const local = '/api/payload/media/s/c/a.png';
	it('returns a local attachment URL as mediaSrc gives it', () => {
		expect(mediaSrc(local)).not.toBeNull();
		expect(firstPicture(`text ![alt](${local}) more`)).toBe(mediaSrc(local));
	});
	it('skips a blocked remote image and returns the next allowed one', () => {
		expect(mediaSrc('https://evil.example/x.png')).toBeNull();
		expect(firstPicture(`![x](https://evil.example/x.png)\n![y](${local})`)).toBe(mediaSrc(local));
	});
	it('accepts a raw img tag', () => {
		expect(firstPicture(`<img alt="a" src="${local}">`)).toBe(mediaSrc(local));
	});
	it('takes the first in document order across both forms', () => {
		expect(firstPicture('<img src="/api/one.png"> ![b](/api/two.png)')).toBe(
			mediaSrc('/api/one.png')
		);
	});
	it("shows a moved thread's own picture from where the thread is now", () => {
		const old = 'http://dm.test:8383/public/payload/media/s/c/pub/general/t1/m1.png';
		expect(firstPicture(`![a](${old})`, { subpath: '/c/pub/movable', shortname: 't1' })).toBe(
			'http://dm.test:8383/public/payload/media/s/c/pub/movable/t1/m1.png'
		);
	});
	it('ignores images in code spans and blocks', () => {
		expect(firstPicture('`![a](/api/x.png)`')).toBeNull();
		expect(firstPicture('```\n![a](/api/x.png)\n```\n')).toBeNull();
		expect(firstPicture('```\n![a](/api/x.png)\n```\n![b](/api/y.png)')).toBe(
			mediaSrc('/api/y.png')
		);
	});
	it('skips an image inside a multi-line fenced block', () => {
		expect(firstPicture('```\nfoo\n![a](/api/x.png)\n```\nend\n\n![b](/api/y.png)')).toBe(
			mediaSrc('/api/y.png')
		);
		expect(firstPicture('```\nfoo\n![a](/api/x.png)\n```\nend')).toBeNull();
	});
	it('skips an image inside an indented code block', () => {
		expect(firstPicture('para\n\n    ![a](/api/x.png)\n')).toBeNull();
	});
	it('accepts a reference-style image', () => {
		expect(firstPicture('![a][r]\n\n[r]: /api/x.png')).toBe(mediaSrc('/api/x.png'));
	});
	it('is null for an empty body', () => {
		expect(firstPicture('')).toBeNull();
		expect(firstPicture(undefined as unknown as string)).toBeNull();
	});
	it('is null with no image', () => {
		expect(firstPicture('just text')).toBeNull();
	});
});

describe('topReaction', () => {
	const rs = [
		{ owner: 'u1', kind: 'like' },
		{ owner: 'u2', kind: 'love' },
		{ owner: 'u3', kind: 'love' },
		{ owner: 'u3', kind: 'love' },
		{ owner: 'me', kind: 'haha' }
	];
	it('picks the kind with the most distinct users', () => {
		expect(topReaction(rs, null, ['like', 'love', 'haha'])).toEqual({
			kind: 'love',
			count: 2,
			mine: false
		});
	});
	it('ties go to the first in kinds', () => {
		const t = [
			{ owner: 'a', kind: 'like' },
			{ owner: 'b', kind: 'love' }
		];
		expect(topReaction(t, null, ['love', 'like'])?.kind).toBe('love');
		expect(topReaction(t, null, ['like', 'love'])?.kind).toBe('like');
	});
	it('ignores kinds not listed, and is null when none', () => {
		expect(topReaction(rs, null, ['like'])?.kind).toBe('like');
		expect(topReaction(rs, null, ['wow'])).toBeNull();
		expect(topReaction([], null, ['like'])).toBeNull();
	});
	it('marks my own reaction', () => {
		expect(topReaction(rs, 'me', ['haha'])).toEqual({ kind: 'haha', count: 1, mine: true });
		expect(topReaction(rs, 'u2', ['love'])?.mine).toBe(true);
	});
});

describe('pollShares', () => {
	it('gives 46/38/16 from 23/19/8 voters and marks my option', () => {
		const v = votes({ a: [...many('x', 22), 'me'], b: many('y', 19), c: many('z', 8) });
		const s = pollShares(poll, v, 'me');
		expect(s.map((r) => r.share)).toEqual([46, 38, 16]);
		expect(s.map((r) => r.mine)).toEqual([true, false, false]);
		expect(s.map((r) => r.key)).toEqual(['a', 'b', 'c']);
	});
	it('11/9/4 voters sum to 100 by largest remainder (46/37/17)', () => {
		const v = votes({ a: many('x', 11), b: many('y', 9), c: many('z', 4) });
		expect(pollShares(poll, v, null).map((r) => r.share)).toEqual([46, 37, 17]);
	});
	it('single-choice shares add up to 100 (largest remainder)', () => {
		const s = pollShares(poll, votes({ a: ['1'], b: ['2'], c: ['3'] }), null);
		expect(s.reduce((n, r) => n + r.share, 0)).toBe(100);
		expect(s.map((r) => r.share)).toEqual([34, 33, 33]);
	});
	it('is all zeros with no votes', () => {
		expect(pollShares(poll, [], 'me').map((r) => r.share)).toEqual([0, 0, 0]);
	});
	it('multi-choice shares are percent of voters and may exceed 100', () => {
		const multi = { ...poll, multiple: true };
		const v: PollVote[] = [
			{ owner: 'u1', options: ['a', 'b'] },
			{ owner: 'u2', options: ['a', 'b', 'c'] },
			{ owner: 'u3', options: ['a'] }
		];
		const s = pollShares(multi, v, 'u3');
		expect(s.map((r) => r.share)).toEqual([100, 67, 33]);
		expect(s.map((r) => r.mine)).toEqual([true, false, false]);
	});
});
