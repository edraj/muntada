import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForumSettings, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	query: h.query
}));

import { invalidateAll, isCached } from '$lib/state/cache.svelte';
import {
	cachedMainReplyCounts,
	cachedQaActivity,
	cachedQaCategoryCounts,
	mainReplyCounts,
	qaActivity,
	qaCategoryCounts,
	qaSchemas,
	solvedShare
} from './qaCounts';

const NOT_DELETED = '-@payload.body.deleted:true';
const SOLVED = '-@payload.body.accepted_reply:null';
const MAIN = '@payload.body.parent:null';

/** An aggregation row as dmart answers it. */
const row = (attributes: Record<string, unknown>) => ({
	resource_type: 'content',
	shortname: 'aggregation',
	subpath: 'c/pub',
	attributes
});
const groups = (folders: string[], n: number) => ({
	records: folders.map((subpath) => row({ subpath, n })),
	total: folders.length
});
const cats = (tier: string, count: number) =>
	Array.from({ length: count }, (_, i) => `/c/${tier}/cat${i + 1}`);

const thread = (subpath: string, shortname: string): Thread =>
	({ uuid: shortname, ref: { subpath, shortname }, shortname }) as unknown as Thread;

const settings = (types: { key: string; qa: boolean }[]): ForumSettings =>
	({
		post_types: types.map((t) => ({ ...t, label: {}, icon: 'x', fields: [] }))
	}) as unknown as ForumSettings;

/** Lets the cache's fetch (a microtask chain) settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	h.query.mockReset();
	h.query.mockResolvedValue({ records: [], total: 0 });
	invalidateAll();
});

describe('solvedShare', () => {
	it('is a whole percent of the questions', () => {
		expect(solvedShare({ questions: 100, solved: 91 })).toBe(91);
		expect(solvedShare({ questions: 3, solved: 2 })).toBe(67);
		expect(solvedShare({ questions: 4, solved: 4 })).toBe(100);
		expect(solvedShare({ questions: 4, solved: 0 })).toBe(0);
	});

	it('is null without questions', () => {
		expect(solvedShare({ questions: 0, solved: 0 })).toBeNull();
	});
});

describe('qaSchemas', () => {
	it('lists the thread schemas of the Q&A post types only', () => {
		const s = settings([
			{ key: 'discussion', qa: false },
			{ key: 'question', qa: true },
			{ key: 'announcement', qa: false },
			{ key: 'help', qa: true }
		]);
		expect(qaSchemas(s)).toEqual(['thread_question', 'thread_help']);
	});

	it('is empty without settings or without a Q&A type', () => {
		expect(qaSchemas(null)).toEqual([]);
		expect(qaSchemas(settings([{ key: 'discussion', qa: false }]))).toEqual([]);
	});

	it('leaves out a key that would not make a shortname', () => {
		expect(qaSchemas(settings([{ key: 'a b', qa: true }]))).toEqual([]);
	});
});

describe('qaCategoryCounts', () => {
	it('counts the questions and the solved ones of each category, keyed by category key', async () => {
		h.query.mockImplementation(async (q: { search: string }) =>
			q.search.includes(SOLVED)
				? { records: [row({ subpath: '/c/pub/qa', n: 2 })], total: 1 }
				: {
						records: [row({ subpath: '/c/pub/qa', n: 5 }), row({ subpath: 'c/pub/help', n: 1 })],
						total: 2
					}
		);
		expect(await qaCategoryCounts(['/c/pub'], ['thread_question'])).toEqual(
			new Map([
				['qa', { questions: 5, solved: 2 }],
				['help', { questions: 1, solved: 0 }]
			])
		);
	});

	it('runs two aggregations per scope over the Q&A threads that are not deleted', async () => {
		await qaCategoryCounts(['/c/pub', '/c/mem'], ['thread_question', 'thread_help']);
		expect(h.query).toHaveBeenCalledTimes(4);
		const sent = h.query.mock.calls.map(([q]) => q);
		expect(sent.map((q) => q.subpath).sort()).toEqual(['/c/mem', '/c/mem', '/c/pub', '/c/pub']);
		for (const q of sent) {
			expect(q).toMatchObject({
				type: 'aggregation',
				filter_types: ['content'],
				filter_schema_names: ['thread_question', 'thread_help'],
				sort_by: 'subpath',
				aggregation_data: {
					group_by: ['subpath'],
					reducers: [{ reducer_name: 'count', alias: 'n' }]
				}
			});
			expect(q.search).toContain(NOT_DELETED);
		}
		expect(sent.filter((q) => q.search.includes(SOLVED))).toHaveLength(2);
	});

	it('sends the same queries for 3 categories as for 30 in the data', async () => {
		for (const count of [3, 30]) {
			h.query.mockReset();
			h.query.mockImplementation(async (q: { subpath: string }) =>
				groups(cats(q.subpath.split('/')[2], count), 1)
			);
			const m = await qaCategoryCounts(['/c/pub', '/c/mem'], ['thread_question']);
			expect(m.size).toBe(count); // the same category keys in both tiers add up
			expect(m.get('cat1')).toEqual({ questions: 2, solved: 2 });
			expect(h.query).toHaveBeenCalledTimes(4);
		}
	});

	it('ignores groups that are not a category folder, and counts that are not numbers', async () => {
		h.query.mockResolvedValue({
			records: [
				row({ subpath: '/c/pub/qa/t1', n: 4 }),
				row({ subpath: '/profiles/bob', n: 1 }),
				row({ subpath: '/c/pub/qa', n: 'x' }),
				row({})
			],
			total: 4
		});
		expect(await qaCategoryCounts(['/c/pub'], ['thread_question'])).toEqual(new Map());
	});

	it('asks nothing without a Q&A type or a scope', async () => {
		expect(await qaCategoryCounts(['/c/pub'], [])).toEqual(new Map());
		expect(await qaCategoryCounts([], ['thread_question'])).toEqual(new Map());
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('mainReplyCounts', () => {
	it('counts the main replies of each thread, 0 for a thread without any', async () => {
		h.query.mockResolvedValue({
			records: [row({ subpath: 'c/pub/qa/t1', n: 3 })],
			total: 1
		});
		const m = await mainReplyCounts(
			[thread('/c/pub/qa', 't1'), thread('/c/pub/qa', 't2')],
			['/c/pub']
		);
		expect(m).toEqual(
			new Map([
				['/c/pub/qa/t1', 3],
				['/c/pub/qa/t2', 0]
			])
		);
	});

	it('runs one aggregation per scope holding some of the threads, over live main replies', async () => {
		const threads = [
			thread('/c/pub/qa', 't1'),
			thread('/c/pub/general', 't2'),
			thread('/c/mem/lounge', 't3')
		];
		await mainReplyCounts(threads, ['/c/pub', '/c/mem', '/c/staff']);
		expect(h.query).toHaveBeenCalledTimes(2);
		const sent = h.query.mock.calls.map(([q]) => q);
		const pub = sent.find((q) => q.subpath === '/c/pub');
		expect(pub).toMatchObject({
			type: 'aggregation',
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			sort_by: 'subpath',
			aggregation_data: {
				group_by: ['subpath'],
				reducers: [{ reducer_name: 'count', alias: 'n' }]
			}
		});
		expect(pub.search).toContain('@subpath:/c/pub/qa/t1|/c/pub/general/t2');
		expect(pub.search).toContain(MAIN);
		expect(pub.search).toContain(NOT_DELETED);
		expect(sent.find((q) => q.subpath === '/c/mem').search).toContain('@subpath:/c/mem/lounge/t3');
	});

	it('sends one query per scope for 3 threads and for 30', async () => {
		for (const count of [3, 30]) {
			h.query.mockClear();
			const threads = Array.from({ length: count }, (_, i) =>
				thread(`/c/pub/cat${i % 3}`, `t${i}`)
			);
			const m = await mainReplyCounts(threads, ['/c/pub']);
			expect(m.size).toBe(count);
			expect(h.query).toHaveBeenCalledTimes(1);
		}
	});

	it('reads a thread outside every scope over its own category', async () => {
		await mainReplyCounts([thread('/c/priv/f', 't1')], ['/c/pub']);
		expect(h.query.mock.calls.map(([q]) => q.subpath)).toEqual(['/c/priv/f']);
	});

	it('asks nothing for no threads', async () => {
		expect(await mainReplyCounts([], ['/c/pub'])).toEqual(new Map());
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('qaActivity', () => {
	it("counts the member's questions and answers over the scopes", async () => {
		h.query
			.mockResolvedValueOnce({
				records: [
					row({ payload_schema_shortname: 'thread_question', n: 3 }),
					row({ payload_schema_shortname: 'thread_help', n: 1 }),
					row({ payload_schema_shortname: 'reply', n: 7 })
				],
				total: 3
			})
			.mockResolvedValueOnce({
				records: [row({ payload_schema_shortname: 'reply', n: 2 })],
				total: 1
			});
		expect(
			await qaActivity('alice', ['/c/pub', '/c/mem'], ['thread_question', 'thread_help'])
		).toEqual({ questions: 4, answers: 9 });
	});

	it('runs one aggregation per scope, by owner, grouped by schema', async () => {
		await qaActivity('alice', ['/c/pub', '/c/mem'], ['thread_question', 'thread_help']);
		expect(h.query).toHaveBeenCalledTimes(2);
		const q = h.query.mock.calls[0][0];
		expect(q).toMatchObject({
			type: 'aggregation',
			subpath: '/c/pub',
			filter_types: ['content'],
			sort_by: 'payload.schema_shortname',
			aggregation_data: {
				group_by: ['payload.schema_shortname'],
				reducers: [{ reducer_name: 'count', alias: 'n' }]
			}
		});
		expect(q.limit).toBeGreaterThanOrEqual(3);
		expect(q.search).toContain('@owner_shortname:alice');
		expect(q.search).toContain(
			'(@payload.schema_shortname:thread_question|thread_help or @payload.schema_shortname:reply @payload.body.parent:null)'
		);
		expect(q.search).toContain(NOT_DELETED);
	});

	it('still counts answers without a Q&A type', async () => {
		h.query.mockResolvedValueOnce({
			records: [row({ payload_schema_shortname: 'reply', n: 2 })],
			total: 1
		});
		expect(await qaActivity('alice', ['/c/pub'], [])).toEqual({ questions: 0, answers: 2 });
		const q = h.query.mock.calls[0][0];
		expect(q.search).toContain('@payload.schema_shortname:reply @payload.body.parent:null');
		expect(q.search).not.toContain(' or ');
	});

	it('asks nothing for a name that is not a username, or without a scope', async () => {
		expect(await qaActivity('a b', ['/c/pub'], ['thread_question'])).toEqual({
			questions: 0,
			answers: 0
		});
		expect(await qaActivity('alice', [], ['thread_question'])).toEqual({
			questions: 0,
			answers: 0
		});
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('the cached counts', () => {
	beforeEach(async () => {
		// the entries of the tests before, reset by invalidateAll, refetch first
		await settle();
		h.query.mockClear();
	});

	it('keep one entry per scopes and schemas', async () => {
		cachedQaCategoryCounts(['/c/pub', '/c/mem'], ['thread_question']);
		cachedQaCategoryCounts(['/c/pub', '/c/mem'], ['thread_question']);
		await settle();
		expect(isCached('qa:categories:/c/pub,/c/mem:thread_question')).toBe(true);
		expect(h.query).toHaveBeenCalledTimes(4);
	});

	it("keep one entry per set of threads, whatever the threads' order", async () => {
		const a = thread('/c/pub/qa', 't1');
		const b = thread('/c/pub/qa', 't2');
		cachedMainReplyCounts([a, b], ['/c/pub']);
		cachedMainReplyCounts([b, a], ['/c/pub']);
		await settle();
		expect(isCached('qa:answers:/c/pub/qa/t1,/c/pub/qa/t2')).toBe(true);
		expect(h.query).toHaveBeenCalledTimes(1);
	});

	it('keep one entry per member and scopes', async () => {
		cachedQaActivity('alice', ['/c/pub'], ['thread_question']);
		cachedQaActivity('alice', ['/c/pub'], ['thread_question']);
		await settle();
		expect(isCached('qa:activity:alice:/c/pub')).toBe(true);
		expect(h.query).toHaveBeenCalledTimes(1);
	});
});
