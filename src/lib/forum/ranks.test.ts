import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResponseRecord } from '$lib/dmart/client';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	query: h.query
}));

import { forgetPostCounts } from './postCounts';
import {
	ACCEPTED_PAGE,
	acceptedCounts,
	acceptedOwner,
	cachedPoints,
	forgetAcceptedCounts,
	primeRanks
} from './ranks';

const QA = ['thread_question'];

/** A reply of `owner` at /c/pub/qa/<thread>, with the questions the join attached. */
function answer(
	owner: string,
	thread = 't1',
	asker: string | null = 'asker',
	questionAt = `c/pub/qa`
): ResponseRecord {
	return {
		resource_type: 'content',
		shortname: `r_${owner}_${thread}`,
		subpath: `c/pub/qa/${thread}`,
		uuid: 'u',
		attributes: {
			owner_shortname: owner,
			...(asker === null
				? {}
				: {
						join: {
							question: [
								{
									resource_type: 'content',
									shortname: thread,
									subpath: questionAt,
									attributes: { owner_shortname: asker }
								}
							]
						}
					})
		}
	} as unknown as ResponseRecord;
}

/** A post-count aggregation row. */
const countRow = (owner: string, n: number) => ({
	resource_type: 'content',
	shortname: 'aggregation',
	subpath: 'c/pub',
	attributes: { owner_shortname: owner, n }
});

beforeEach(() => {
	h.query.mockReset();
	forgetPostCounts();
	forgetAcceptedCounts();
});

describe('acceptedOwner', () => {
	it('counts a reply whose joined question sits right above it, asked by someone else', () => {
		expect(acceptedOwner(answer('ann'))).toBe('ann');
	});

	it('never counts your own accepted answer, a bare row, or a question elsewhere', () => {
		expect(acceptedOwner(answer('ann', 't1', 'ann'))).toBeNull();
		expect(acceptedOwner(answer('ann', 't1', null))).toBeNull();
		expect(acceptedOwner(answer('ann', 't1', 'asker', 'c/pub/other'))).toBeNull();
	});
});

describe('acceptedCounts', () => {
	it('one search per scope: the authors’ live replies inner-joined to live questions that accepted them', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		const out = await acceptedCounts(['ann', 'bob', 'ann'], ['/c/pub', '/c/mem'], QA);
		expect(out).toEqual(
			new Map([
				['ann', 0],
				['bob', 0]
			])
		);
		expect(h.query).toHaveBeenCalledTimes(2);
		const q = h.query.mock.calls[0][0];
		expect(q).toMatchObject({
			type: 'search',
			subpath: '/c/pub',
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: '@owner_shortname:ann|bob -@payload.body.deleted:true',
			sort_by: 'created_at',
			limit: ACCEPTED_PAGE,
			offset: 0
		});
		expect(q.join).toEqual([
			{
				join_on: 'shortname:payload.body.accepted_reply',
				alias: 'question',
				type: 'inner',
				query: expect.objectContaining({
					subpath: '/c/pub',
					filter_schema_names: QA,
					search: '-@payload.body.accepted_reply:null -@payload.body.deleted:true'
				})
			}
		]);
		expect(h.query.mock.calls[1][0].subpath).toBe('/c/mem');
	});

	it('counts each author’s accepted answers over the scopes, leaving out self-accepted ones', async () => {
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/c/pub'
				? {
						records: [answer('ann', 't1'), answer('ann', 't2'), answer('bob', 't3', 'bob')],
						total: 3
					}
				: { records: [answer('bob', 't4')], total: 1 }
		);
		expect(await acceptedCounts(['ann', 'bob'], ['/c/pub', '/c/mem'], QA)).toEqual(
			new Map([
				['ann', 2],
				['bob', 1]
			])
		);
	});

	it('reads the next page while a page comes back full', async () => {
		const full = Array.from({ length: ACCEPTED_PAGE }, (_, i) => answer('ann', `t${i}`));
		h.query
			.mockResolvedValueOnce({ records: full, total: -1 })
			.mockResolvedValueOnce({ records: [answer('ann', 'last')], total: -1 });
		expect((await acceptedCounts(['ann'], ['/c/pub'], QA)).get('ann')).toBe(ACCEPTED_PAGE + 1);
		expect(h.query.mock.calls.map(([q]) => q.offset)).toEqual([0, ACCEPTED_PAGE]);
	});

	it('asks nothing without a Q&A type, and never sends a name that is not a username', async () => {
		expect(await acceptedCounts(['ann'], ['/c/pub'], [])).toEqual(new Map([['ann', 0]]));
		expect(h.query).not.toHaveBeenCalled();
		h.query.mockResolvedValue({ records: [], total: 0 });
		await acceptedCounts(['ann', 'a b|c', 'x:y'], ['/c/pub'], QA);
		expect(h.query.mock.calls[0][0].search).toBe(
			'@owner_shortname:ann -@payload.body.deleted:true'
		);
	});
});

describe('primeRanks and cachedPoints', () => {
	function serve(posts: Record<string, number>, accepted: ResponseRecord[]) {
		h.query.mockImplementation(async (q: { type: string }) =>
			q.type === 'aggregation'
				? { records: Object.entries(posts).map(([u, n]) => countRow(u, n)), total: 1 }
				: { records: accepted, total: accepted.length }
		);
	}

	it('points once both counts are in: posts plus 10 per accepted answer', async () => {
		serve({ ann: 7, bob: 2 }, [answer('ann', 't1'), answer('ann', 't2')]);
		primeRanks(['ann', 'bob'], ['/c/pub'], QA, null);
		expect(cachedPoints('ann')).toBeUndefined();
		await vi.waitFor(() => expect(cachedPoints('ann')).toBe(27));
		expect(cachedPoints('bob')).toBe(2);
		// one aggregation and one search for both authors
		expect(h.query).toHaveBeenCalledTimes(2);
	});

	it('reads nobody it holds again, and starts over for another reader', async () => {
		serve({ ann: 1 }, []);
		primeRanks(['ann'], ['/c/pub'], QA, 'carl');
		await vi.waitFor(() => expect(cachedPoints('ann')).toBe(1));
		h.query.mockClear();
		primeRanks(['ann'], ['/c/pub'], QA, 'carl');
		expect(h.query).not.toHaveBeenCalled();
		// signed out: what was read for carl is dropped before the visitor's read
		primeRanks(['ann'], ['/c/pub'], QA, null);
		expect(cachedPoints('ann')).toBeUndefined();
		await vi.waitFor(() => expect(cachedPoints('ann')).toBe(1));
	});

	it('a failed accepted-answers read leaves the rank to the posts alone', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.query.mockImplementation(async (q: { type: string }) => {
			if (q.type === 'aggregation') return { records: [countRow('ann', 12)], total: 1 };
			throw new Error('join refused');
		});
		primeRanks(['ann'], ['/c/pub'], QA, null);
		await vi.waitFor(() => expect(cachedPoints('ann')).toBe(12));
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('nothing is read before the reader’s scopes are known', () => {
		primeRanks(['ann'], [], QA, null);
		expect(h.query).not.toHaveBeenCalled();
	});
});
