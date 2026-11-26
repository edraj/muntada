import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repliesSubpath } from '$lib/model/paths';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ query: vi.fn(), getEntry: vi.fn() }));
vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<typeof import('$lib/dmart/client')>()),
	query: h.query,
	getEntry: h.getEntry
}));

import { DmartError } from '$lib/dmart/client';
import { parseDmartDate } from '$lib/model/mappers';
import { rec } from './conversations.testkit';
import {
	conversationRows,
	forgetJqRefusal,
	getReply,
	JQ_REFUSAL_MS,
	listReplies,
	listReplyIndex,
	mainRepliesSearch,
	REPLY_INDEX_JQ,
	repliesByName
} from './replies';

const thread: Thread = {
	uuid: 'u1',
	ref: { subpath: '/c/pub/qa', shortname: 'q1' },
	shortname: 'q1',
	tier: 'pub',
	category: 'qa',
	postType: 'question',
	owner: 'alice',
	createdAt: new Date(2026, 10, 17, 6),
	updatedAt: new Date(2026, 10, 17, 6),
	body: {
		title: 'Q',
		body: '',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: 'q1_r2',
		poll: null,
		fields: {}
	}
};

const replyRecord = (shortname: string, created: string) => ({
	resource_type: 'content',
	uuid: shortname,
	shortname,
	subpath: 'c/pub/qa/q1',
	attributes: {
		is_active: true,
		owner_shortname: 'bob',
		created_at: created,
		updated_at: created,
		payload: { content_type: 'json', schema_shortname: 'reply', body: { body: 'hi' } }
	}
});

beforeEach(() => {
	vi.clearAllMocks();
	forgetJqRefusal();
});

describe("a thread's ref is enough (known from the URL before the thread is read)", () => {
	it('the index, a main-list page, replies by name and a conversation read below the ref', async () => {
		const ref = { subpath: '/c/pub/qa', shortname: 'q1' };
		h.query.mockResolvedValue({ records: [], total: 0 });
		await listReplyIndex(ref);
		await listReplies(ref, { main: { adopt: [] } });
		await repliesByName(ref, ['a']);
		await conversationRows(ref, 'a');
		expect(h.query.mock.calls.map((c) => c[0].subpath)).toEqual([
			'/c/pub/qa/q1',
			'/c/pub/qa/q1',
			'/c/pub/qa/q1',
			'/c/pub/qa/q1'
		]);
	});
});

describe('listReplies', () => {
	it('lists the replies directly under the thread, oldest first, 20 at a time', async () => {
		h.query.mockResolvedValue({
			records: [
				replyRecord('q1_r1', '2026-11-17T07:00:00'),
				replyRecord('q1_r2', '2026-11-17T08:00:00')
			],
			total: 25
		});
		const out = await listReplies(thread.ref);
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			subpath: repliesSubpath(thread.ref),
			exact_subpath: true,
			filter_types: ['content'],
			sort_by: 'created_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			retrieve_total: true,
			limit: 50,
			offset: 0
		});
		expect(out.total).toBe(25);
		expect(out.items.map((r) => r.shortname)).toEqual(['q1_r1', 'q1_r2']);
		expect(out.items[0].thread).toEqual(thread.ref);
	});

	it('pages with offset and limit', async () => {
		h.query.mockResolvedValue({ records: [], total: 25 });
		await listReplies(thread.ref, { offset: 20, limit: 10 });
		expect(h.query.mock.calls[0][0]).toMatchObject({ offset: 20, limit: 10 });
	});
});

describe('getReply', () => {
	it('reads one reply under the thread, or null', async () => {
		h.getEntry.mockResolvedValueOnce({
			shortname: 'q1_r2',
			uuid: 'u',
			owner_shortname: 'mod1',
			created_at: '2026-11-17T08:00:00',
			updated_at: '2026-11-17T08:00:00',
			payload: { content_type: 'json', schema_shortname: 'reply', body: { body: 'answer' } }
		});
		const r = await getReply(thread, 'q1_r2');
		expect(h.getEntry).toHaveBeenCalledWith('content', '/c/pub/qa/q1', 'q1_r2');
		expect(r).toMatchObject({
			shortname: 'q1_r2',
			owner: 'mod1',
			ref: { subpath: '/c/pub/qa/q1', shortname: 'q1_r2' },
			thread: thread.ref,
			body: { body: 'answer', deleted: false }
		});
		h.getEntry.mockResolvedValueOnce(null);
		expect(await getReply(thread, 'gone')).toBeNull();
	});
});

describe('listReplyIndex', () => {
	const row = (n: number) => ({
		shortname: `r${n}`,
		owner: 'bob',
		created_at: '2026-11-18T09:00:00',
		deleted: false
	});
	const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => row(from + i));
	const names = (xs: { shortname: string }[]) => xs.map((x) => x.shortname);

	it('one query for up to 1,000 replies, every reply in light form, oldest first', async () => {
		h.query.mockResolvedValue({
			records: [
				{ shortname: 'r1', owner: 'bob', created_at: '2026-11-18T09:00:00', deleted: false }
			],
			total: 1
		});
		expect(await listReplyIndex(thread.ref)).toEqual([
			{
				shortname: 'r1',
				parent: null,
				owner: 'bob',
				createdAt: parseDmartDate('2026-11-18T09:00:00'),
				deleted: false
			}
		]);
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query.mock.calls[0][0]).toEqual({
			subpath: '/c/pub/qa/q1',
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			retrieve_json_payload: true,
			retrieve_total: true,
			sort_by: 'created_at',
			sort_type: 'ascending',
			limit: 1000,
			offset: 0,
			jq_filter: REPLY_INDEX_JQ
		});
	});

	it('the jq filter is the exact trimmed row', () => {
		expect(REPLY_INDEX_JQ).toBe(
			'{shortname, owner: .attributes.owner_shortname, created_at: .attributes.created_at, parent: .attributes.payload.body.parent, deleted: .attributes.payload.body.deleted}'
		);
	});

	it('a thread of 2,345 replies: offsets 0, 1000 and 2000, concatenated in that order', async () => {
		h.query.mockImplementation(async (q: { offset: number; retrieve_total?: boolean }) => {
			const n = Math.min(1000, 2345 - q.offset);
			// a later page answering first must not reorder the result
			if (q.offset === 1000) await new Promise((res) => setTimeout(res, 10));
			return { records: rows(q.offset, n), total: 2345 };
		});
		const out = await listReplyIndex(thread.ref);
		expect(out).toHaveLength(2345);
		expect(names(out)).toEqual(Array.from({ length: 2345 }, (_, i) => `r${i}`));
		const calls = h.query.mock.calls.map((c) => c[0]);
		expect(calls.map((c) => c.offset).sort((a, b) => a - b)).toEqual([0, 1000, 2000]);
		expect(calls.filter((c) => c.retrieve_total)).toHaveLength(1);
		expect(calls.find((c) => c.retrieve_total).offset).toBe(0);
	});

	it('when dmart refuses the jq filter (503, then JQ_ERROR), the page is fetched again without it and read from full records', async () => {
		for (const err of [
			new DmartError('busy', 503, 'http', 503),
			new DmartError('jq failed', 0, 'JQ_ERROR', 400)
		]) {
			h.query.mockReset();
			forgetJqRefusal(); // the 503 is remembered (below): each case starts afresh
			h.query.mockRejectedValueOnce(err).mockResolvedValueOnce({
				records: [
					rec('r1', null, '2026-11-18T09:00:00'),
					rec('r2', 'r1', '2026-11-18T09:05:00', 'cy', true)
				],
				total: 2
			});
			const out = await listReplyIndex(thread.ref);
			expect(out).toEqual([
				{
					shortname: 'r1',
					parent: null,
					owner: 'bob',
					createdAt: parseDmartDate('2026-11-18T09:00:00'),
					deleted: false
				},
				{
					shortname: 'r2',
					parent: 'r1',
					owner: 'cy',
					createdAt: parseDmartDate('2026-11-18T09:05:00'),
					deleted: true
				}
			]);
			expect(h.query).toHaveBeenCalledTimes(2);
			expect(h.query.mock.calls[0][0].jq_filter).toBe(REPLY_INDEX_JQ);
			expect(h.query.mock.calls[1][0]).not.toHaveProperty('jq_filter');
			expect(h.query.mock.calls[1][0]).toMatchObject({
				offset: 0,
				limit: 1000,
				retrieve_total: true
			});
		}
	});

	it('a jwtauth error is thrown as is, never retried', async () => {
		const err = new DmartError('expired', 401, 'jwtauth', 401);
		h.query.mockRejectedValue(err);
		await expect(listReplyIndex(thread.ref)).rejects.toBe(err);
		expect(h.query).toHaveBeenCalledTimes(1);
	});

	it('an error on the retry without the filter is thrown', async () => {
		const err = new DmartError('down', 500, 'http', 500);
		h.query.mockRejectedValue(err);
		await expect(listReplyIndex(thread.ref)).rejects.toBe(err);
		expect(h.query).toHaveBeenCalledTimes(2);
	});

	describe('a jq refusal is remembered for 10 minutes', () => {
		const full = { records: [rec('r1', null, '2026-11-18T09:00:00')], total: 1 };
		const jqSent = () => h.query.mock.calls.map((c) => 'jq_filter' in c[0]);

		afterEach(() => {
			vi.useRealTimers();
		});

		it('JQ_ERROR (121, no jq on this dmart): later reads go without the filter, one request each', async () => {
			for (const err of [
				new DmartError('jq binary not available on this dmart deployment', 121, 'request', 400)
			]) {
				h.query.mockReset();
				forgetJqRefusal();
				h.query.mockRejectedValueOnce(err).mockResolvedValue(full);
				expect(names(await listReplyIndex(thread.ref))).toEqual(['r1']);
				expect(names(await listReplyIndex(thread.ref))).toEqual(['r1']);
				expect(await conversationRows(thread.ref, 'r0')).toHaveLength(1);
				expect(jqSent()).toEqual([true, false, false, false]);
			}
		});

		it('after 10 minutes the filter is tried again', async () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date(2026, 10, 25, 9));
			h.query
				.mockRejectedValueOnce(new DmartError('no jq', 121, 'request', 400))
				.mockResolvedValue(full);
			await listReplyIndex(thread.ref);
			vi.setSystemTime(Date.now() + JQ_REFUSAL_MS - 1000);
			await listReplyIndex(thread.ref);
			vi.setSystemTime(Date.now() + 1000);
			await listReplyIndex(thread.ref);
			expect(jqSent()).toEqual([true, false, false, true]);
		});

		it('any other error (a 503 from a restart or a proxy too) is retried once without the filter, as before, and not remembered', async () => {
			for (const err of [
				new DmartError('down', 500, 'http', 500),
				new DmartError('unavailable', 503, 'http', 503),
				new DmartError('jq is at capacity, retry shortly', 120, 'internal', 500)
			]) {
				h.query.mockReset();
				h.query.mockRejectedValueOnce(err).mockResolvedValue(full);
				await listReplyIndex(thread.ref);
				await listReplyIndex(thread.ref);
				expect(jqSent()).toEqual([true, false, true]);
			}
		});
	});

	it('rows that cannot be read (no shortname) are left out', async () => {
		h.query.mockResolvedValue({
			records: [row(1), { owner: 'bob', created_at: '2026-11-18T09:00:00' }],
			total: 2
		});
		expect(names(await listReplyIndex(thread.ref))).toEqual(['r1']);
	});

	const offsets = () => h.query.mock.calls.map((c) => c[0].offset);

	it('a dmart that caps the page below 1,000 (300 here): pages on by what came back until the total, every row once', async () => {
		h.query.mockImplementation(async (q: { offset: number }) => ({
			records: rows(q.offset, Math.max(0, Math.min(300, 2345 - q.offset))),
			total: 2345
		}));
		const out = await listReplyIndex(thread.ref);
		expect(names(out)).toEqual(Array.from({ length: 2345 }, (_, i) => `r${i}`));
		expect(offsets()).toEqual([0, 300, 600, 900, 1200, 1500, 1800, 2100]);
		expect(h.query.mock.calls.filter((c) => c[0].retrieve_total)).toHaveLength(1);
	});

	it('without a total (the client falls back to the page length): pages on while pages come back full, up to a short one', async () => {
		h.query.mockImplementation(async (q: { offset: number }) => {
			const n = Math.max(0, Math.min(1000, 2345 - q.offset));
			return { records: rows(q.offset, n), total: n };
		});
		expect(await listReplyIndex(thread.ref)).toHaveLength(2345);
		expect(offsets()).toEqual([0, 1000, 2000]);
	});

	it('a row on both sides of a page boundary (a created_at tie) is kept once, where it came first', async () => {
		h.query
			.mockResolvedValueOnce({ records: rows(0, 3), total: 5 }) // capped at 3
			.mockResolvedValueOnce({
				records: [{ ...row(2), deleted: true }, row(3), row(4)],
				total: 5
			});
		const out = await listReplyIndex(thread.ref);
		expect(names(out)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
		expect(out[2].deleted).toBe(false);
		expect(offsets()).toEqual([0, 3]);
	});

	it('the offset moves by the rows dmart returned, also those that cannot be read', async () => {
		h.query
			.mockResolvedValueOnce({ records: [row(0), { owner: 'x' }, row(2)], total: 4 })
			.mockResolvedValueOnce({ records: [row(3)], total: 4 });
		expect(names(await listReplyIndex(thread.ref))).toEqual(['r0', 'r2', 'r3']);
		expect(offsets()).toEqual([0, 3]);
	});

	it('stops on an empty page, and on a page that brings no new reply (an offset ignored)', async () => {
		h.query.mockResolvedValueOnce({ records: rows(0, 2), total: 9 }).mockResolvedValueOnce({
			records: [],
			total: 9
		});
		expect(await listReplyIndex(thread.ref)).toHaveLength(2);
		expect(offsets()).toEqual([0, 2]);

		h.query.mockReset();
		h.query.mockResolvedValue({ records: rows(0, 1000), total: 1000 });
		expect(await listReplyIndex(thread.ref)).toHaveLength(1000);
		expect(offsets()).toEqual([0, 1000]);
	});
});

describe('mainRepliesSearch', () => {
	it('parent:null alone, or with orphans by name; Arabic names kept, unsafe ones dropped', () => {
		expect(mainRepliesSearch([])).toBe('@payload.body.parent:null');
		expect(mainRepliesSearch(['o1', 'سعيد_1'])).toBe(
			'@payload.body.parent:null or @shortname:o1|سعيد_1'
		);
		expect(mainRepliesSearch(['a b', 'x|y'])).toBe('@payload.body.parent:null');
	});
});

describe('listReplies with main', () => {
	it('sends mainRepliesSearch; without it the query has no search, as today', async () => {
		h.query.mockResolvedValue({ records: [replyRecord('r1', '2026-11-17T07:00:00')], total: 1 });
		await listReplies(thread.ref, { main: { adopt: ['o'] } });
		expect(h.query.mock.calls[0][0]).toMatchObject({
			search: '@payload.body.parent:null or @shortname:o',
			limit: 50,
			offset: 0
		});
		await listReplies(thread.ref, { main: { adopt: [] }, offset: 20 });
		expect(h.query.mock.calls[1][0]).toMatchObject({
			search: '@payload.body.parent:null',
			offset: 20
		});
		await listReplies(thread.ref);
		expect(h.query.mock.calls[2][0]).not.toHaveProperty('search');
	});
});

describe('repliesByName', () => {
	it('one query by name, oldest first; none for no names', async () => {
		h.query.mockResolvedValue({
			records: [replyRecord('a', '2026-11-17T07:00:00'), replyRecord('s1', '2026-11-17T08:00:00')],
			total: 2
		});
		const out = await repliesByName(thread.ref, ['s1', 'a']);
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query.mock.calls[0][0]).toEqual({
			subpath: '/c/pub/qa/q1',
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			filter_shortnames: ['s1', 'a'],
			retrieve_json_payload: true,
			sort_by: 'created_at',
			sort_type: 'ascending',
			limit: 2,
			offset: 0
		});
		expect(out.map((x) => x.shortname)).toEqual(['a', 's1']);
		h.query.mockClear();
		expect(await repliesByName(thread.ref, [])).toEqual([]);
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('conversationRows', () => {
	it("searches the host's members, and without the jq filter when dmart refuses it", async () => {
		h.query.mockReset();
		h.query
			.mockRejectedValueOnce(new DmartError('jq failed', 0, 'JQ_ERROR', 400))
			.mockResolvedValueOnce({ records: [rec('s1', 'a', '2026-11-18T09:00:00', 'cy')], total: 1 });
		const out = await conversationRows(thread.ref, 'a');
		expect(out.map((x) => [x.shortname, x.parent, x.owner])).toEqual([['s1', 'a', 'cy']]);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			search: '@payload.body.parent:a',
			jq_filter: REPLY_INDEX_JQ
		});
		expect(h.query.mock.calls[1][0]).not.toHaveProperty('jq_filter');
		expect(h.query.mock.calls[1][0]).toMatchObject({ search: '@payload.body.parent:a' });
	});
	it('a name that is not a shortname never reaches a search', async () => {
		h.query.mockReset();
		await expect(conversationRows(thread.ref, 'a or b')).rejects.toThrow();
		expect(h.query).not.toHaveBeenCalled();
	});
});
