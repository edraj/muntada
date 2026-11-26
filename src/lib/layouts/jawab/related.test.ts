import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResponseRecord } from '$lib/dmart/client';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ query: h.query }));

import { invalidateAll, isCached } from '$lib/state/cache.svelte';
import {
	BEST_MATCH,
	findRelated,
	pickRelated,
	relatedQuestions,
	relatedSearch,
	relatedWords
} from './related';

const thread = (n: string, title = `Question ${n}`, cat = 'general'): Thread =>
	({
		uuid: n,
		ref: { subpath: `/c/pub/${cat}`, shortname: n },
		shortname: n,
		category: cat,
		body: { title }
	}) as unknown as Thread;
/** A thread record as dmart returns it. */
const rec = (n: string, cat = 'general'): ResponseRecord =>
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
				schema_shortname: 'thread_question',
				body: { title: `Question ${n}`, body: '' }
			}
		}
	}) as unknown as ResponseRecord;

/** Lets the cache's fetch (a microtask chain) settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	vi.clearAllMocks();
	invalidateAll();
});

describe('relatedWords', () => {
	it('keeps the longest distinct words of three letters or more, at most four', () => {
		expect(relatedWords('How do I bake sourdough bread at home?')).toEqual([
			'sourdough',
			'bread',
			'bake',
			'home'
		]);
		expect(relatedWords('Bread, BREAD and bread!')).toEqual(['bread']);
	});

	it('drops words with digits or symbols, and the search keywords', () => {
		expect(relatedWords('ipv6 setup @admin c++ x200 (router) a-b *wild* | or and')).toEqual([
			'router',
			'setup'
		]);
	});

	it('takes Arabic words, diacritics included', () => {
		expect(relatedWords('كيف أخبز الخُبز في البيت؟')).toEqual(['الخُبز', 'البيت', 'أخبز', 'كيف']);
	});

	it('finds nothing in a title without such words', () => {
		expect(relatedWords('Hi 2 u!')).toEqual([]);
		expect(relatedWords('')).toEqual([]);
	});
});

describe('relatedSearch', () => {
	it('looks for any of the words, in live threads only', () => {
		expect(relatedSearch(['bread', 'bake'])).toBe(
			'(bread or bake) @payload.schema_shortname:thread_* -@payload.body.deleted:true'
		);
	});
});

describe('pickRelated', () => {
	it('takes the scopes in turns, drops the thread itself and repeats, keeps four', () => {
		const pub = [thread('t1'), thread('a'), thread('b'), thread('c')];
		const mem = [thread('x', 'X', 'lounge'), thread('a'), thread('y', 'Y', 'lounge')];
		expect(pickRelated([pub, mem], thread('t1')).map((x) => x.shortname)).toEqual([
			'a',
			'x',
			'b',
			'c'
		]);
	});
});

describe('findRelated', () => {
	it('runs one best-match query per scope for 8 threads, then picks', async () => {
		h.query.mockImplementation(async ({ subpath }: { subpath: string }) => ({
			records: subpath === '/c/pub' ? [rec('t1'), rec('a'), rec('b')] : [rec('m', 'lounge')],
			total: 0
		}));
		const t = thread('t1', 'How do I bake bread?');
		const found = await findRelated(t, ['/c/pub', '/c/mem']);
		expect(h.query).toHaveBeenCalledTimes(2);
		for (const [q] of h.query.mock.calls) {
			expect(q).toMatchObject({
				filter_types: ['content'],
				search: relatedSearch(['bread', 'bake', 'how']),
				retrieve_json_payload: true,
				sort_by: BEST_MATCH,
				limit: 8
			});
			expect(BEST_MATCH.trim()).toBe('');
		}
		expect(h.query.mock.calls.map(([q]) => q.subpath)).toEqual(['/c/pub', '/c/mem']);
		expect(found.map((x) => x.shortname)).toEqual(['a', 'm', 'b']);
		expect(found[1].category).toBe('lounge');
	});

	it('reads nothing for a title without words worth looking for', async () => {
		expect(await findRelated(thread('t1', 'Hi 2 u'), ['/c/pub'])).toEqual([]);
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('relatedQuestions', () => {
	it('keeps one entry per thread', async () => {
		h.query.mockResolvedValue({ records: [rec('a')], total: 1 });
		const t = thread('t1', 'How do I bake bread?');
		const q = relatedQuestions(t, ['/c/pub'])!;
		expect(relatedQuestions(t, ['/c/pub'])).toBe(q);
		await settle();
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(isCached('jawab:related:/c/pub/general/t1')).toBe(true);
		expect(q.data?.map((x) => x.shortname)).toEqual(['a']);
	});

	it('is null, with no entry and no query, without words', () => {
		expect(relatedQuestions(thread('t2', '1 2 3'), ['/c/pub'])).toBeNull();
		expect(isCached('jawab:related:/c/pub/general/t2')).toBe(false);
	});
});
