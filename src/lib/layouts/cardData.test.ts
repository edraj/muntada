import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ client: { query: vi.fn(), getEntry: vi.fn() } }));
vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	...h.client
}));

import { invalidateAll, isCached } from '$lib/state/cache.svelte';
import { followsThread } from '$lib/forum/follows';
import { cardAnswer, cardReactions, cardVotes, followRecords } from './cardData';

const thread = (over: Partial<Thread['body']> = {}, n = 't1'): Thread =>
	({
		uuid: 'abc',
		ref: { subpath: '/c/pub/general', shortname: n },
		shortname: n,
		owner: 'bob',
		body: { accepted_reply: null, ...over }
	}) as unknown as Thread;

/** Lets the cache's fetch (a microtask chain) settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	vi.clearAllMocks();
	invalidateAll();
	h.client.query.mockResolvedValue({ records: [] });
	h.client.getEntry.mockResolvedValue(null);
});

describe('cardReactions', () => {
	it('reads the opening post once however many times it is asked', async () => {
		const t = thread();
		cardReactions(t);
		cardReactions(t);
		await settle();
		cardReactions(t);
		expect(h.client.query).toHaveBeenCalledTimes(1);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			type: 'attachments',
			subpath: '/c/pub/general/t1',
			exact_subpath: true
		});
	});
});

describe('cardVotes', () => {
	it('shares the entry PollBlock reads', async () => {
		cardVotes(thread());
		await settle();
		expect(isCached('votes:/c/pub/general/t1')).toBe(true);
	});
});

describe('cardAnswer', () => {
	it('asks for the accepted reply, under the thread page key', async () => {
		cardAnswer(thread({ accepted_reply: 'r9' }));
		await settle();
		expect(isCached('reply:/c/pub/general/t1/r9')).toBe(true);
		expect(h.client.getEntry).toHaveBeenCalledWith('content', '/c/pub/general/t1', 'r9');
	});
	it('is null, and creates no entry, without an accepted reply', () => {
		expect(cardAnswer(thread())).toBeNull();
		expect(isCached('reply:/c/pub/general/t1/null')).toBe(false);
	});
});

describe('followRecords', () => {
	it('is one entry per member', async () => {
		followRecords('alice');
		followRecords('alice');
		await settle();
		// (earlier tests' entries may refetch after invalidateAll: count this member's own query)
		const own = h.client.query.mock.calls.filter((c) => c[0].subpath === '/follows/alice');
		expect(own).toHaveLength(1);
		expect(isCached('following:alice')).toBe(true);
	});

	it('keeps a muted record, so an owned thread then reads as not followed', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					shortname: 'abc',
					subpath: '/follows/bob',
					attributes: {
						payload: {
							body: { thread_subpath: '/c/pub/general/t1', state: 'muted', since: '2026-01-01' }
						}
					}
				}
			]
		});
		const q = followRecords('bob');
		await settle();
		const t = thread();
		const rec = q.data?.find((f) => f.key === 'abc') ?? null;
		expect(rec?.state).toBe('muted');
		expect(followsThread(t, rec, 'bob')).toBe(false);
		expect(followsThread(t, null, 'bob')).toBe(true);
	});
});
