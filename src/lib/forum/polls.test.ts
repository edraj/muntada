import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Poll, PollVote, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		create: vi.fn(async () => ({})),
		remove: vi.fn(async () => {})
	},
	session: { user: { shortname: 'alice' } as { shortname: string } | null }
}));

vi.mock('$lib/dmart/client', async (actual) => ({
	...h.client,
	DmartError: (await actual<typeof import('$lib/dmart/client')>()).DmartError
}));
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));

import { DmartError } from '$lib/dmart/client';

import { listVotes, PollError, pollClosed, retractVote, tally, vote } from './polls';

const AT = '/c/pub/general/p1';

const poll = (over: Partial<Poll> = {}): Poll => ({
	question: 'Which?',
	options: [
		{ key: 'a', label: 'A' },
		{ key: 'b', label: 'B' },
		{ key: 'c', label: 'C' }
	],
	multiple: true,
	closes_at: null,
	...over
});

const thread = (p: Poll | null = poll()): Thread => ({
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 'p1' },
	shortname: 'p1',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'bob',
	createdAt: new Date(0),
	updatedAt: new Date(0),
	body: {
		title: 'T',
		body: '',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: p,
		fields: {}
	}
});

const voteRec = (owner: string, options: unknown, shortname = `vote_${owner}`) => ({
	resource_type: 'json',
	shortname,
	subpath: 'c/pub/general/p1',
	attributes: { owner_shortname: owner, payload: { content_type: 'json', body: { options } } }
});

beforeEach(() => {
	vi.clearAllMocks();
	h.session.user = { shortname: 'alice' };
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});
afterEach(() => vi.useRealTimers());

describe('tally', () => {
	it('counts multi-option votes and ignores unknown option keys', () => {
		const votes: PollVote[] = [
			{ owner: 'alice', options: ['a', 'b'] },
			{ owner: 'bob', options: ['b', 'zzz'] },
			{ owner: 'carol', options: ['nope'] }
		];
		expect(tally(poll(), votes)).toEqual([
			{ key: 'a', label: 'A', count: 1, voters: ['alice'] },
			{ key: 'b', label: 'B', count: 2, voters: ['alice', 'bob'] },
			{ key: 'c', label: 'C', count: 0, voters: [] }
		]);
	});

	it('counts one option per vote on a single-choice poll', () => {
		const votes: PollVote[] = [{ owner: 'alice', options: ['zzz', 'b', 'a'] }];
		const rows = tally(poll({ multiple: false }), votes);
		expect(rows.map((r) => r.count)).toEqual([0, 1, 0]);
	});
});

describe('pollClosed', () => {
	it('is open without closes_at and closed once it has passed', () => {
		const now = new Date(2026, 10, 17, 12, 0, 0);
		expect(pollClosed(poll(), now)).toBe(false);
		expect(pollClosed(poll({ closes_at: '2026-11-17T11:59:00' }), now)).toBe(true);
		expect(pollClosed(poll({ closes_at: '2026-11-18T00:00:00' }), now)).toBe(false);
	});
});

describe('listVotes', () => {
	it('reads the vote_<user> json attachments of the thread', async () => {
		h.client.query.mockResolvedValue({
			records: [
				voteRec('alice', ['a']),
				voteRec('bob', ['b', 'c']),
				voteRec('mallory', ['a'], 'vote_bob'), // filed under someone else's name
				voteRec('carol', 'not-a-list'),
				{ ...voteRec('dave', ['a']), shortname: 'settings' } // not a vote
			],
			total: -1
		});
		expect(await listVotes(thread())).toEqual([
			{ owner: 'alice', options: ['a'] },
			{ owner: 'bob', options: ['b', 'c'] }
		]);
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				type: 'attachments',
				subpath: AT,
				exact_subpath: true,
				filter_types: ['json']
			})
		);
	});
});

describe('vote', () => {
	it('writes the json attachment vote_<me> with the chosen options', async () => {
		await vote(thread(), ['a', 'c']);
		expect(h.client.create).toHaveBeenCalledWith('json', AT, 'vote_alice', {
			is_active: true,
			payload: { content_type: 'json', body: { options: ['a', 'c'] } }
		});
		expect(h.client.remove).not.toHaveBeenCalled();
	});

	it('replacing my vote removes vote_<me> first, then writes it again (never over it)', async () => {
		const order: string[] = [];
		h.client.remove.mockImplementationOnce(async () => void order.push('remove'));
		h.client.create.mockImplementationOnce(async () => (order.push('create'), {}));
		await vote(thread(), ['b'], true);
		expect(order).toEqual(['remove', 'create']);
		expect(h.client.remove).toHaveBeenCalledWith('json', AT, 'vote_alice');
		expect(h.client.create).toHaveBeenCalledWith('json', AT, 'vote_alice', {
			is_active: true,
			payload: { content_type: 'json', body: { options: ['b'] } }
		});
	});

	it('replacing a vote another tab already removed still votes; another failure stops it', async () => {
		h.client.remove.mockRejectedValueOnce(new DmartError('attachment not found', 220, 'request'));
		await vote(thread(), ['b'], true);
		expect(h.client.create).toHaveBeenCalledTimes(1);
		h.client.remove.mockRejectedValueOnce(new DmartError('not allowed', 401, 'request', 401));
		await expect(vote(thread(), ['c'], true)).rejects.toBeInstanceOf(DmartError);
		expect(h.client.create).toHaveBeenCalledTimes(1);
	});

	it('after closes_at rejects without a network call', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 10, 17, 12, 0, 0));
		const closed = thread(poll({ closes_at: '2026-11-17T11:00:00' }));
		await expect(vote(closed, ['a'])).rejects.toBeInstanceOf(PollError);
		await expect(vote(closed, ['a'])).rejects.toMatchObject({ reason: 'closed' });
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.query).not.toHaveBeenCalled();
	});

	it('rejects unknown, empty or too many options without a network call', async () => {
		await expect(vote(thread(), ['zzz'])).rejects.toMatchObject({ reason: 'invalid' });
		await expect(vote(thread(), [])).rejects.toMatchObject({ reason: 'invalid' });
		await expect(vote(thread(poll({ multiple: false })), ['a', 'b'])).rejects.toMatchObject({
			reason: 'invalid'
		});
		await expect(vote(thread(null), ['a'])).rejects.toMatchObject({ reason: 'invalid' });
		expect(h.client.create).not.toHaveBeenCalled();
	});
});

describe('retractVote', () => {
	it('deletes vote_<me>', async () => {
		await retractVote(thread());
		expect(h.client.remove).toHaveBeenCalledWith('json', AT, 'vote_alice');
	});

	it('after closes_at rejects without a network call', async () => {
		const closed = thread(poll({ closes_at: '2000-01-01' }));
		await expect(retractVote(closed)).rejects.toMatchObject({ reason: 'closed' });
		expect(h.client.remove).not.toHaveBeenCalled();
	});
});
