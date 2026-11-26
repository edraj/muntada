import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FollowRecord, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		getEntry: vi.fn(),
		create: vi.fn(async () => ({})),
		patch: vi.fn(async () => {})
	},
	invalidate: vi.fn()
}));

vi.mock('$lib/dmart/client', () => h.client);
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate }));

import {
	ensureFollowing,
	followsThread,
	getFollow,
	listFollowing,
	listFollowRecords,
	setFollow
} from './follows';

const KEY = '0123456789abcdef0123456789abcdef';

const thread = (owner = 'bob', uuid = '01234567-89AB-cdef-0123-456789abcdef'): Thread => ({
	uuid,
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner,
	createdAt: new Date(0),
	updatedAt: new Date(0),
	body: {
		title: 'T',
		body: 'B',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	}
});

const rec = (state: FollowRecord['state']): FollowRecord => ({
	key: KEY,
	threadSubpath: '/c/pub/general/t1',
	state,
	since: new Date(0)
});

// The entry route's bare shape: payload at the top level.
const bare = (state: string, since = '2026-01-01T00:00:00.000Z') => ({
	shortname: KEY,
	payload: { body: { thread_subpath: '/c/pub/general/t1', state, since } }
});

const entry = (state: string, since = '2026-01-01T00:00:00.000Z', shortname = KEY) => ({
	shortname,
	subpath: '/follows/alice',
	attributes: {
		payload: { body: { thread_subpath: '/c/pub/general/t1', state, since } }
	}
});

beforeEach(() => {
	vi.clearAllMocks();
	h.client.getEntry.mockResolvedValue(null);
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

describe('followsThread', () => {
	it('counts the owner unless muted', () => {
		expect(followsThread(thread('alice'), null, 'alice')).toBe(true);
		expect(followsThread(thread('alice'), rec('muted'), 'alice')).toBe(false);
		expect(followsThread(thread('alice'), rec('following'), 'alice')).toBe(true);
	});
	it('needs a following record for anyone else', () => {
		expect(followsThread(thread('bob'), null, 'alice')).toBe(false);
		expect(followsThread(thread('bob'), rec('following'), 'alice')).toBe(true);
		expect(followsThread(thread('bob'), rec('muted'), 'alice')).toBe(false);
	});
});

describe('getFollow', () => {
	it('reads the record keyed by the thread uuid', async () => {
		h.client.getEntry.mockResolvedValue(bare('muted'));
		const r = await getFollow('alice', thread());
		expect(h.client.getEntry).toHaveBeenCalledWith('content', '/follows/alice', KEY);
		expect(r).toMatchObject({ key: KEY, state: 'muted', threadSubpath: '/c/pub/general/t1' });
		expect(r?.since).toEqual(new Date('2026-01-01T00:00:00.000Z'));
	});
	it('is null when there is none, or the thread has no uuid', async () => {
		expect(await getFollow('alice', thread())).toBeNull();
		expect(await getFollow('alice', thread('bob', ''))).toBeNull();
	});
});

describe('setFollow', () => {
	it('creates the record when none exists', async () => {
		await setFollow('alice', thread(), 'following');
		expect(h.client.create).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, attrs] = h.client.create.mock.calls[0] as unknown as [
			string,
			string,
			string,
			{ payload: { schema_shortname: string; body: Record<string, unknown> } }
		];
		expect([rt, subpath, shortname]).toEqual(['content', '/follows/alice', KEY]);
		expect(attrs.payload.schema_shortname).toBe('follow_record');
		expect(attrs.payload.body).toMatchObject({
			thread_subpath: '/c/pub/general/t1',
			state: 'following'
		});
		expect(h.client.patch).not.toHaveBeenCalled();
	});
	it('patches only the state when one exists', async () => {
		h.client.getEntry.mockResolvedValue(bare('following'));
		await setFollow('alice', thread(), 'muted');
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.patch).toHaveBeenCalledWith('content', '/follows/alice', KEY, {
			payload: { content_type: 'json', body: { state: 'muted' } }
		});
	});
	it('takes the record the caller already read, and reads nothing itself', async () => {
		await setFollow('alice', thread(), 'following', { known: null });
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.create).toHaveBeenCalledTimes(1);
		await setFollow('alice', thread(), 'muted', { known: rec('following') });
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.create).toHaveBeenCalledTimes(1);
		expect(h.client.patch).toHaveBeenCalledWith('content', '/follows/alice', KEY, {
			payload: { content_type: 'json', body: { state: 'muted' } }
		});
	});
	it('writes nothing for a thread without a uuid', async () => {
		await setFollow('alice', thread('bob', ''), 'following');
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.patch).not.toHaveBeenCalled();
	});
});

describe('ensureFollowing', () => {
	it('leaves an existing muted record alone', async () => {
		h.client.getEntry.mockResolvedValue(bare('muted'));
		await ensureFollowing('alice', thread());
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.patch).not.toHaveBeenCalled();
		expect(h.invalidate).not.toHaveBeenCalled();
	});
	it('refreshes the member’s follows (the Follow button) once it follows', async () => {
		h.client.getEntry.mockResolvedValue(null);
		await ensureFollowing('alice', thread());
		expect(h.invalidate).toHaveBeenCalledWith('/follows/alice');
	});
	it('creates following when there is none, reading the record once', async () => {
		await ensureFollowing('alice', thread());
		expect(h.client.getEntry).toHaveBeenCalledTimes(1);
		expect(h.client.create).toHaveBeenCalledTimes(1);
		const attrs = (
			h.client.create.mock.calls[0] as unknown as [
				string,
				string,
				string,
				{ payload: { body: { state: string } } }
			]
		)[3];
		expect(attrs.payload.body.state).toBe('following');
	});
	it('skips a thread without a uuid', async () => {
		await ensureFollowing('alice', thread('bob', ''));
		expect(h.client.create).not.toHaveBeenCalled();
	});
});

describe('listFollowing', () => {
	it('queries following records of the member, newest since first', async () => {
		h.client.query.mockResolvedValue({
			records: [
				entry('following', '2026-01-01T00:00:00.000Z', 'a'),
				entry('following', '2026-03-01T00:00:00.000Z', 'b'),
				entry('muted', '2026-04-01T00:00:00.000Z', 'c')
			],
			total: 3
		});
		const out = await listFollowing('alice');
		expect(out.map((r) => r.key)).toEqual(['b', 'a']);
		const q = h.client.query.mock.calls[0][0];
		expect(q).toMatchObject({
			subpath: '/follows/alice',
			exact_subpath: true,
			filter_schema_names: ['follow_record'],
			retrieve_json_payload: true
		});
	});

	it('drops muted records, which listFollowRecords keeps', async () => {
		h.client.query.mockResolvedValue({
			records: [
				entry('following', '2026-01-01T00:00:00.000Z', 'a'),
				entry('muted', '2026-04-01T00:00:00.000Z', 'c')
			],
			total: 2
		});
		expect((await listFollowing('alice')).map((r) => r.key)).toEqual(['a']);
		const all = await listFollowRecords('alice');
		expect(all.map((r) => [r.key, r.state])).toEqual([
			['c', 'muted'],
			['a', 'following']
		]);
	});

	it('leaves category and tag follows to followTopics (they share the folder)', async () => {
		const topic = (kind: string, shortname: string) => ({
			shortname,
			subpath: '/follows/alice',
			attributes: {
				payload: {
					body: { kind, target: 'general', state: 'following', since: '2026-02-01T00:00:00Z' }
				}
			}
		});
		h.client.query.mockResolvedValue({
			records: [
				entry('following', '2026-01-01T00:00:00.000Z', 'a'),
				topic('category', 'fc_1'),
				topic('tag', 'ft_1'),
				{
					shortname: 'b',
					subpath: '/follows/alice',
					attributes: {
						payload: {
							body: {
								kind: 'thread',
								thread_subpath: '/c/pub/general/t2',
								state: 'following',
								since: '2026-03-01T00:00:00Z'
							}
						}
					}
				}
			],
			total: 4
		});
		expect((await listFollowRecords('alice')).map((r) => r.key).sort()).toEqual(['a', 'b']);
	});
});
