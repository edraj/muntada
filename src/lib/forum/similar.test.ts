import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResponseRecord } from '$lib/dmart/client';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ query: h.query }));

import {
	findSimilar,
	pickSimilar,
	SIMILAR_SHOWN,
	similarWords,
	titleScore,
	titleWorthSearching
} from './similar';

const thread = (n: string, title: string, cat = 'general', day = 1, deleted = false): Thread =>
	({
		uuid: n,
		ref: { subpath: `/c/pub/${cat}`, shortname: n },
		shortname: n,
		category: cat,
		createdAt: new Date(2026, 10, day),
		body: { title, deleted }
	}) as unknown as Thread;

const rec = (n: string, title: string, cat = 'general'): ResponseRecord =>
	({
		resource_type: 'content',
		shortname: n,
		subpath: `c/pub/${cat}`,
		uuid: n,
		attributes: {
			owner_shortname: 'ann',
			created_at: '2026-11-01T09:00:00Z',
			updated_at: '2026-11-01T09:00:00Z',
			payload: {
				content_type: 'json',
				schema_shortname: 'thread_discussion',
				body: { title, body: '' }
			}
		}
	}) as unknown as ResponseRecord;

beforeEach(() => vi.clearAllMocks());

describe('titleWorthSearching', () => {
	it('starts at three words or twelve characters', () => {
		expect(titleWorthSearching('')).toBe(false);
		expect(titleWorthSearching('Two words')).toBe(false);
		expect(titleWorthSearching('a b c')).toBe(true);
		expect(titleWorthSearching('Sourdough!!!')).toBe(true);
		expect(titleWorthSearching('   padded   ')).toBe(false);
		expect(titleWorthSearching('خبز العجين المخمر')).toBe(true);
	});
});

describe('similarWords', () => {
	it('looks for the longest words once the title is long enough', () => {
		expect(similarWords('sourdough')).toEqual([]);
		expect(similarWords('Why does my sourdough not rise?')).toEqual([
			'sourdough',
			'does',
			'rise',
			'why'
		]);
	});

	it('keeps search syntax out', () => {
		expect(similarWords('@payload:* or (x) and | "quoted" words')).toEqual(['quoted', 'words']);
	});
});

describe('titleScore', () => {
	it('counts the words the title holds, in any case', () => {
		expect(titleScore('How do I make Sourdough bread rise?', ['sourdough', 'bread', 'rise'])).toBe(
			3
		);
		expect(titleScore('Best flour for bread', ['sourdough', 'bread'])).toBe(1);
		expect(titleScore('', ['x'])).toBe(0);
	});
});

describe('pickSimilar', () => {
	const words = ['sourdough', 'bread', 'rise'];
	it('puts the chosen category first, each part ranked by title words then newest', () => {
		const mine = [
			thread('a', 'Bread', 'baking', 1),
			thread('b', 'Sourdough bread rise', 'baking', 2)
		];
		const rest = [
			thread('c', 'Bread rise', 'general', 9),
			thread('d', 'Sourdough', 'general', 8),
			thread('e', 'Bread', 'general', 7)
		];
		expect(pickSimilar(mine, rest, words).map((t) => t.shortname)).toEqual([
			'b',
			'a',
			'c',
			'd',
			'e'
		]);
	});

	it('shows each thread once, no deleted one, at most five', () => {
		const t = thread('a', 'Bread', 'baking');
		const many = Array.from({ length: 8 }, (_, i) => thread(`x${i}`, 'Bread', 'general', i + 1));
		const out = pickSimilar([t], [t, thread('z', 'Bread', 'general', 1, true), ...many], words);
		expect(out).toHaveLength(SIMILAR_SHOWN);
		expect(out.map((x) => x.shortname)).toEqual(['a', 'x7', 'x6', 'x5', 'x4']);
	});
});

describe('findSimilar', () => {
	it('asks nothing for a short title', async () => {
		expect(await findSimilar('Hi there', { scopes: ['/c/pub'] })).toEqual([]);
		expect(h.query).not.toHaveBeenCalled();
	});

	it('reads the chosen category and every scope, then picks', async () => {
		h.query.mockImplementation(async (q: { subpath: string }) => ({
			records:
				q.subpath === '/c/pub/baking'
					? [rec('a', 'Sourdough starter', 'baking')]
					: q.subpath === '/c/pub'
						? [rec('a', 'Sourdough starter', 'baking'), rec('b', 'Sourdough bread rise')]
						: [rec('m', 'Members sourdough', 'lounge')]
		}));
		const out = await findSimilar('Why does my sourdough bread not rise', {
			category: { key: 'baking', tier: 'pub' },
			scopes: ['/c/pub', '/c/mem']
		});
		expect(out.map((t) => t.shortname)).toEqual(['a', 'b', 'm']);
		expect(h.query).toHaveBeenCalledTimes(3);
		const first = h.query.mock.calls[0][0];
		expect(first).toMatchObject({ subpath: '/c/pub/baking', exact_subpath: true, limit: 10 });
		expect(first.search).toBe(
			'(sourdough or bread or does or rise) @payload.schema_shortname:thread_* -@payload.body.deleted:true'
		);
		expect(h.query.mock.calls[1][0]).not.toHaveProperty('exact_subpath');
	});

	it('reads only the scopes without a chosen category', async () => {
		h.query.mockResolvedValue({ records: [] });
		expect(await findSimilar('Sourdough bread rising', { scopes: ['/c/pub'] })).toEqual([]);
		expect(h.query).toHaveBeenCalledTimes(1);
	});
});
