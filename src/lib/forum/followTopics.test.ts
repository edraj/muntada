import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		getEntry: vi.fn(),
		create: vi.fn(),
		remove: vi.fn()
	},
	invalidateEveryTab: vi.fn()
}));

vi.mock('$lib/dmart/client', async (orig) => ({
	DmartError: (await orig<typeof import('$lib/dmart/client')>()).DmartError,
	...h.client
}));
vi.mock('$lib/state/cache.svelte', () => ({
	cached: vi.fn(),
	invalidateEveryTab: h.invalidateEveryTab
}));

import { DmartError } from '$lib/dmart/client';
import { followTopicKey } from '$lib/model/followTopics';
import {
	followTopic,
	followsTopic,
	listTopicFollows,
	probeFollowTopics,
	unfollowTopic
} from './followTopics';

beforeEach(() => {
	vi.resetAllMocks();
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

const rec = (kind: string, target: string, since: string) => ({
	shortname: followTopicKey(kind as 'tag', target),
	subpath: '/follows/alice',
	attributes: { payload: { body: { kind, target, state: 'following', since } } }
});

describe('readiness', () => {
	it('is ready once the marker is there; a forum without it needs the update', async () => {
		h.client.getEntry.mockResolvedValue({ shortname: 'follow_topics_ready' });
		expect(await probeFollowTopics()).toBe('ready');
		expect(h.client.getEntry).toHaveBeenCalledWith('content', '/settings', 'follow_topics_ready');
		h.client.getEntry.mockResolvedValue(null);
		expect(await probeFollowTopics()).toBe('needs_update');
		h.client.getEntry.mockRejectedValue(new Error('down'));
		expect(await probeFollowTopics()).toBe('unknown');
	});
});

describe('listTopicFollows', () => {
	it("reads the member's category and tag follows from their folder, newest first", async () => {
		h.client.query.mockResolvedValue({
			records: [
				rec('category', 'general', '2026-12-01T00:00:00Z'),
				rec('tag', 'news', '2026-12-05T00:00:00Z'),
				{ shortname: 'abc', attributes: { payload: { body: { state: 'following' } } } }
			],
			total: 3
		});
		const out = await listTopicFollows('alice');
		expect(out.map((f) => [f.kind, f.target])).toEqual([
			['tag', 'news'],
			['category', 'general']
		]);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			subpath: '/follows/alice',
			exact_subpath: true,
			filter_schema_names: ['follow_record'],
			search: '@payload.body.kind:category|tag'
		});
		expect(followsTopic(out, 'tag', 'news')).toBe(true);
		expect(followsTopic(out, 'category', 'news')).toBe(false);
		expect(followsTopic(undefined, 'tag', 'news')).toBe(false);
		expect(await listTopicFollows('a b')).toEqual([]);
	});
});

describe('follow and unfollow', () => {
	it('writes one record by its key; following again is fine; the lists refresh', async () => {
		h.client.create.mockResolvedValue(undefined);
		await followTopic('alice', 'tag', 'c-sharp');
		const [rt, subpath, shortname, attrs] = h.client.create.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual([
			'content',
			'/follows/alice',
			followTopicKey('tag', 'c-sharp')
		]);
		expect(attrs.payload).toMatchObject({
			schema_shortname: 'follow_record',
			body: { kind: 'tag', target: 'c-sharp', state: 'following' }
		});
		expect(h.invalidateEveryTab).toHaveBeenCalledWith('/follows/alice');

		h.client.create.mockRejectedValue(new DmartError('entry exists', 400, 'request', 400));
		await expect(followTopic('alice', 'tag', 'c-sharp')).resolves.toBeUndefined();
		h.client.create.mockRejectedValue(new DmartError('no create access', 401, 'request', 401));
		await expect(followTopic('alice', 'tag', 'c-sharp')).rejects.toThrow();
		await expect(followTopic('alice', 'tag', 'c++')).rejects.toThrow();
	});

	it('removes the record; one that is not there is fine', async () => {
		h.client.remove.mockResolvedValue(undefined);
		await unfollowTopic('alice', 'category', 'general');
		expect(h.client.remove).toHaveBeenCalledWith(
			'content',
			'/follows/alice',
			followTopicKey('category', 'general')
		);
		h.client.remove.mockRejectedValue(new DmartError('not found', 404, 'db', 220));
		await expect(unfollowTopic('alice', 'category', 'general')).resolves.toBeUndefined();
		h.client.remove.mockRejectedValue(new DmartError('down', 500, 'request', 500));
		await expect(unfollowTopic('alice', 'category', 'general')).rejects.toThrow();
	});
});
