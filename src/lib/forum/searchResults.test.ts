import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	getThread: vi.fn(),
	threadStats: vi.fn(),
	fetchReads: vi.fn(),
	joinedAt: vi.fn()
}));
vi.mock('./threads', () => ({ getThread: h.getThread, threadStats: h.threadStats }));
vi.mock('./reads', () => ({ fetchReads: h.fetchReads, joinedAt: h.joinedAt }));

import { threadKey } from '$lib/model/paths';
import type { Category, Thread } from '$lib/model/types';
import type { SearchHit } from './search';
import { groupHits, resolveHits } from './searchResults';

const cat = { key: 'general', tier: 'pub' } as Category;
const found = (k: string) => (k === 'general' ? cat : undefined);
const date = new Date(2026, 0, 1);

const thread = (shortname: string): Thread =>
	({
		uuid: `uu-${shortname}`,
		ref: { subpath: '/c/pub/general', shortname },
		shortname,
		tier: 'pub',
		category: 'general',
		createdAt: date
	}) as Thread;

/** A search page whose threads are `known` (searchPosts read them), or none. */
const searched = (hits: SearchHit[], known: Thread[] = []) => ({
	hits,
	threads: new Map(known.map((t) => [`${t.ref.subpath}/${t.shortname}`, t]))
});

const hit = (shortname: string, kind: SearchHit['kind'], snippet = ''): SearchHit => ({
	kind,
	thread: { subpath: '/c/pub/general', shortname },
	category: 'general',
	title: shortname,
	snippet,
	owner: 'bob',
	createdAt: date,
	reply: null
});

beforeEach(() => {
	vi.resetAllMocks();
	h.fetchReads.mockResolvedValue(new Map());
	h.joinedAt.mockResolvedValue(null);
});

describe('resolveHits', () => {
	it('turns thread hits into table items with stats, one stats call per category', async () => {
		h.getThread.mockImplementation(async (_c: Category, s: string) => thread(s));
		h.threadStats.mockResolvedValue(
			new Map([
				['a', { replies: 3, lastActivity: date }],
				['b', { replies: 0, lastActivity: date }]
			])
		);
		const r = await resolveHits(searched([hit('a', 'thread'), hit('b', 'thread')]), null, found);
		expect(h.threadStats).toHaveBeenCalledTimes(1);
		expect(r.items['/c/pub/general/a'].stats.replies).toBe(3);
		expect(r.items['/c/pub/general/a'].thread.shortname).toBe('a');
		expect(h.fetchReads).not.toHaveBeenCalled();
	});

	it('loads read records and join date for a member', async () => {
		h.getThread.mockImplementation(async (_c: Category, s: string) => thread(s));
		h.threadStats.mockResolvedValue(new Map());
		const rec = { key: threadKey(thread('a')), threadSubpath: '', seen: 2, readAt: date };
		h.fetchReads.mockResolvedValue(new Map([[threadKey(thread('a')), rec]]));
		h.joinedAt.mockResolvedValue(date);
		const r = await resolveHits(searched([hit('a', 'thread'), hit('b', 'thread')]), 'bob', found);
		expect(h.fetchReads).toHaveBeenCalledWith('bob', [
			threadKey(thread('a')),
			threadKey(thread('b'))
		]);
		expect(r.joined).toBe(date);
		expect(r.items['/c/pub/general/a'].read).toBe(rec);
		expect(r.items['/c/pub/general/b'].read).toBeUndefined();
	});

	it('skips the join date when asked (later pages)', async () => {
		h.getThread.mockImplementation(async (_c: Category, s: string) => thread(s));
		h.threadStats.mockResolvedValue(new Map());
		const r = await resolveHits(searched([hit('a', 'thread')]), 'bob', found, { joined: false });
		expect(h.joinedAt).not.toHaveBeenCalled();
		expect(r.joined).toBeNull();
	});

	it('leaves out a thread that cannot be loaded, without failing', async () => {
		h.getThread.mockImplementation(async (_c: Category, s: string) => {
			if (s === 'gone') throw new Error('403');
			return thread(s);
		});
		h.threadStats.mockResolvedValue(new Map());
		const r = await resolveHits(
			searched([hit('gone', 'thread'), hit('ok', 'thread')]),
			null,
			found
		);
		expect(Object.keys(r.items)).toEqual(['/c/pub/general/ok']);
	});

	it('uses the threads the search read, and GETs only one still missing', async () => {
		h.getThread.mockImplementation(async (_c: Category, s: string) => thread(s));
		h.threadStats.mockResolvedValue(new Map([['a', { replies: 2, lastActivity: date }]]));
		const known = { ...thread('a'), body: { title: 'From the search' } } as Thread;
		const r = await resolveHits(
			searched([hit('a', 'thread'), hit('a', 'reply'), hit('b', 'reply')], [known]),
			null,
			found
		);
		expect(h.getThread).toHaveBeenCalledTimes(1);
		expect(h.getThread).toHaveBeenCalledWith(cat, 'b');
		expect(r.items['/c/pub/general/a'].thread).toBe(known);
		expect(r.items['/c/pub/general/a'].stats.replies).toBe(2);
		expect(Object.keys(r.items).sort()).toEqual(['/c/pub/general/a', '/c/pub/general/b']);
	});

	it('leaves out a known thread of a category the forum does not list (as a GET would)', async () => {
		h.threadStats.mockResolvedValue(new Map());
		const stray = { ...thread('x'), category: 'gone' } as Thread;
		const r = await resolveHits(searched([hit('x', 'thread')], [stray]), null, found);
		expect(r.items).toEqual({});
		expect(h.getThread).not.toHaveBeenCalled();
	});

	it('reads stats, read records and the join date at once', async () => {
		let release!: (m: Map<string, unknown>) => void;
		h.threadStats.mockReturnValue(new Promise((r) => (release = r)));
		const done = resolveHits(searched([hit('a', 'thread')], [thread('a')]), 'bob', found);
		await vi.waitFor(() => expect(h.threadStats).toHaveBeenCalled());
		expect(h.fetchReads).toHaveBeenCalledWith('bob', [threadKey(thread('a'))]);
		expect(h.joinedAt).toHaveBeenCalledWith('bob');
		release(new Map());
		expect((await done).joined).toBeNull();
	});
});

describe('groupHits', () => {
	const item = (s: string) => ({
		thread: thread(s),
		stats: { replies: 1, lastActivity: date }
	});

	it('groups reply hits under their thread, in first-hit order', () => {
		const items = { '/c/pub/general/a': item('a'), '/c/pub/general/b': item('b') };
		const groups = groupHits(
			[hit('a', 'reply', 'r1'), hit('b', 'thread'), hit('a', 'reply', 'r2'), hit('a', 'thread')],
			items
		);
		expect(groups.map((g) => g.key)).toEqual(['/c/pub/general/a', '/c/pub/general/b']);
		expect(groups[0].replies.map((r) => r.snippet)).toEqual(['r1', 'r2']);
		expect(groups[0].hit.kind).toBe('thread');
		expect(groups[1].replies).toEqual([]);
	});

	it('drops hits whose thread could not be loaded', () => {
		const groups = groupHits([hit('gone', 'thread'), hit('gone', 'reply'), hit('a', 'thread')], {
			'/c/pub/general/a': item('a')
		});
		expect(groups.map((g) => g.item.thread.shortname)).toEqual(['a']);
	});
});
