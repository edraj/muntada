import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Thread, TierKey } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: { query: vi.fn(), patch: vi.fn() },
	latestPage: vi.fn(),
	statsByScope: vi.fn()
}));
vi.mock('$lib/dmart/client', () => h.client);
vi.mock('./threads', async (orig) => ({
	...(await orig<typeof import('./threads')>()),
	latestPage: h.latestPage,
	statsByScope: h.statsByScope
}));
vi.mock('./reads', async (orig) => ({ ...(await orig<typeof import('./reads')>()) }));
vi.mock('./follows', () => ({ listFollowing: vi.fn() }));
vi.mock('./userPosts', () => ({ recentByUser: vi.fn() }));

import { latestPinnedFirst, pinnedLatest } from './lists';

const now = new Date('2026-11-17T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const KEY = (n: number) => String(n).padStart(32, '0');

function thr(
	n: number,
	o: { pinned?: boolean; deleted?: boolean; created?: Date; tier?: TierKey } = {}
): Thread {
	const tier = o.tier ?? 'pub';
	return {
		uuid: KEY(n),
		ref: { subpath: `/c/${tier}/general`, shortname: `t${n}` },
		shortname: `t${n}`,
		tier,
		category: 'general',
		postType: 'discussion',
		owner: 'bob',
		createdAt: o.created ?? daysAgo(1),
		updatedAt: new Date(0),
		body: {
			title: `T${n}`,
			body: '',
			tags: [],
			pinned: o.pinned ?? false,
			locked: false,
			deleted: o.deleted ?? false,
			accepted_reply: null,
			poll: null,
			fields: {},
			edited_at: null
		}
	} as Thread;
}
const record = (t: Thread) => ({
	resource_type: 'content',
	uuid: t.uuid,
	shortname: t.shortname,
	subpath: t.ref.subpath.slice(1),
	attributes: {
		owner_shortname: t.owner,
		created_at: t.createdAt.toISOString(),
		payload: { schema_shortname: 'thread_discussion', body: t.body }
	}
});
const item = (t: Thread, replies = 0, lastActivity = t.createdAt) => ({
	thread: t,
	stats: { replies, lastActivity }
});
const names = (xs: { thread: Thread }[]) => xs.map((x) => x.thread.shortname);
const pinnedQueries = () =>
	h.client.query.mock.calls
		.map((c) => c[0])
		.filter((q) => String(q.search ?? '').includes('@payload.body.pinned:true'));

beforeEach(() => {
	vi.resetAllMocks();
	h.statsByScope.mockResolvedValue(new Map());
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

describe('pinnedLatest', () => {
	it('asks each readable scope for its pinned threads that are thread-schema records, not deleted', async () => {
		await pinnedLatest(['/c/pub', '/c/mem']);
		const qs = pinnedQueries();
		expect(qs.map((q) => q.subpath)).toEqual(['/c/pub', '/c/mem']);
		for (const q of qs) {
			expect(q.search).toContain('@payload.body.pinned:true');
			expect(q.search).toContain('@payload.schema_shortname:thread_*');
			expect(q.search).toContain('-@payload.body.deleted:true');
			expect(q.filter_types).toEqual(['content']);
			expect(q.retrieve_json_payload).toBe(true);
		}
	});

	it('asks nothing without a readable scope', async () => {
		expect(await pinnedLatest([])).toEqual([]);
		expect(h.client.query).not.toHaveBeenCalled();
	});

	it('leaves out deleted threads and gives each its reply stats, by last activity', async () => {
		const old = thr(1, { pinned: true, created: daysAgo(90) });
		const busy = thr(2, { pinned: true, created: daysAgo(60) });
		const gone = thr(3, { pinned: true, deleted: true });
		h.client.query.mockResolvedValueOnce({ records: [old, busy, gone].map(record), total: 3 });
		h.statsByScope.mockResolvedValueOnce(
			new Map([['/c/pub/general/t2', { replies: 7, lastActivity: daysAgo(2) }]])
		);
		const out = await pinnedLatest(['/c/pub']);
		expect(names(out)).toEqual(['t2', 't1']);
		expect(out[0].stats).toEqual({ replies: 7, lastActivity: daysAgo(2) });
		expect(out[1].stats).toEqual({ replies: 0, lastActivity: daysAgo(90) });
	});
});

describe('latestPinnedFirst', () => {
	it('puts an old pinned thread first on the first page, beyond its activity window', async () => {
		const pinnedOld = thr(1, { pinned: true, created: daysAgo(90) });
		const recent = [thr(2), thr(3)];
		h.client.query.mockResolvedValueOnce({ records: [record(pinnedOld)], total: 1 });
		h.latestPage.mockResolvedValueOnce({ items: recent.map((t) => item(t)), next: daysAgo(5) });
		const page = await latestPinnedFirst(['/c/pub']);
		expect(names(page.items)).toEqual(['t1', 't2', 't3']);
		expect(page.next).toEqual(daysAgo(5));
		expect(h.latestPage).toHaveBeenCalledWith(['/c/pub'], {});
	});

	it('shows a pinned thread that is also recently active once, in the pinned group', async () => {
		const pinned = thr(1, { pinned: true });
		h.client.query.mockResolvedValueOnce({ records: [record(pinned)], total: 1 });
		h.latestPage.mockResolvedValueOnce({ items: [item(thr(2)), item(pinned)], next: null });
		const page = await latestPinnedFirst(['/c/pub']);
		expect(names(page.items)).toEqual(['t1', 't2']);
	});

	it("doesn't repeat pinned threads on a later page, and asks for no pinned ones there", async () => {
		const pinnedOld = thr(1, { pinned: true, created: daysAgo(90) });
		const before = daysAgo(5);
		h.latestPage.mockResolvedValueOnce({
			items: [item(thr(4), 0, daysAgo(80)), item(pinnedOld)],
			next: null
		});
		const page = await latestPinnedFirst(['/c/pub'], { before });
		expect(names(page.items)).toEqual(['t4']);
		expect(h.latestPage).toHaveBeenCalledWith(['/c/pub'], { before });
		expect(pinnedQueries()).toEqual([]);
	});

	it('only asks the readable scopes for pinned threads', async () => {
		h.latestPage.mockResolvedValueOnce({ items: [], next: null });
		await latestPinnedFirst(['/c/pub', '/c/mem']);
		expect(pinnedQueries().map((q) => q.subpath)).toEqual(['/c/pub', '/c/mem']);
		expect(h.latestPage).toHaveBeenCalledWith(['/c/pub', '/c/mem'], {});
	});
	it('leaves out the mutes: in the pinned query, on the client, and in the page it asks for', async () => {
		const mutes = {
			members: ['carol'],
			categories: [{ tier: 'pub' as TierKey, key: 'quiet' }]
		};
		const mine = thr(1, { pinned: true });
		// past what one search carries: the client drops it too
		const carols = { ...thr(2, { pinned: true }), owner: 'carol' };
		h.client.query.mockResolvedValueOnce({ records: [mine, carols].map(record), total: 2 });
		h.latestPage.mockResolvedValueOnce({ items: [], next: null });
		const page = await latestPinnedFirst(['/c/pub', '/c/mem/quiet'], { mutes });
		expect(names(page.items)).toEqual(['t1']);
		// the muted category's own scope is not read at all
		const qs = pinnedQueries();
		expect(qs.map((q) => q.subpath)).toEqual(['/c/pub']);
		expect(qs[0].search).toContain('-@owner_shortname:carol');
		expect(qs[0].search).toContain('-@subpath:/c/pub/quiet');
		expect(h.latestPage).toHaveBeenCalledWith(['/c/pub', '/c/mem/quiet'], { mutes });
	});
});
