import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadRecord, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		create: vi.fn(async () => ({})),
		patch: vi.fn(async () => {}),
		getEntry: vi.fn()
	}
}));
vi.mock('$lib/dmart/client', () => h.client);

import {
	firstUnreadIndex,
	fetchReads,
	isUnread,
	joinedAt,
	newCount,
	readAt,
	seenWriter
} from './reads';
import { forgetProfile, getProfile, primeProfiles } from './profiles';

const now = new Date('2026-11-17T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const rec = (seen: number): ReadRecord => ({
	key: 'k',
	threadSubpath: '/c/pub/general',
	seen,
	readAt: daysAgo(1)
});
const thr = (uuid = '3F2A1B00-AAAA-4C4C-8D8D-0123456789AB', subpath = '/c/pub/general'): Thread =>
	({ uuid, ref: { subpath, shortname: 't1' }, shortname: 't1' }) as Thread;

beforeEach(() => {
	vi.clearAllMocks();
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

describe('newCount', () => {
	it('is replies minus seen, never below zero, 0 without a record', () => {
		expect(newCount(12, rec(9))).toBe(3);
		expect(newCount(5, rec(7))).toBe(0);
		expect(newCount(4, undefined)).toBe(0);
	});
});

describe('isUnread', () => {
	const joined = daysAgo(10);
	it('an opened thread with replies past seen, active in the last 30 days', () => {
		const t = { createdAt: daysAgo(40), lastActivity: daysAgo(2), replies: 10 };
		expect(isUnread(t, rec(5), { now, joinedAt: joined })).toBe(true);
	});
	it('the same thread last active 31 days ago is not', () => {
		const t = { createdAt: daysAgo(40), lastActivity: daysAgo(31), replies: 10 };
		expect(isUnread(t, rec(5), { now, joinedAt: joined })).toBe(false);
	});
	it('an opened thread with nothing past seen is not', () => {
		const t = { createdAt: daysAgo(3), lastActivity: daysAgo(2), replies: 5 };
		expect(isUnread(t, rec(5), { now, joinedAt: joined })).toBe(false);
	});
	it('a never-opened thread created 3 days ago, joined 10 days ago', () => {
		const t = { createdAt: daysAgo(3), lastActivity: daysAgo(3), replies: 0 };
		expect(isUnread(t, undefined, { now, joinedAt: joined })).toBe(true);
	});
	it('a never-opened thread created 8 days ago is not', () => {
		const t = { createdAt: daysAgo(8), lastActivity: daysAgo(8), replies: 0 };
		expect(isUnread(t, undefined, { now, joinedAt: joined })).toBe(false);
	});
	it('a never-opened thread created before the member joined is not', () => {
		const t = { createdAt: daysAgo(3), lastActivity: daysAgo(3), replies: 0 };
		expect(isUnread(t, undefined, { now, joinedAt: daysAgo(1) })).toBe(false);
	});
	it('a visitor (joinedAt null) never has unread threads', () => {
		const t = { createdAt: daysAgo(3), lastActivity: daysAgo(2), replies: 10 };
		expect(isUnread(t, undefined, { now, joinedAt: null })).toBe(false);
		expect(isUnread(t, rec(5), { now, joinedAt: null })).toBe(false);
	});
});

describe('firstUnreadIndex', () => {
	it('is seen when replies remain, else null', () => {
		expect(firstUnreadIndex({ seen: 9 } as ReadRecord, 12)).toBe(9);
		expect(firstUnreadIndex({ seen: 12 } as ReadRecord, 12)).toBeNull();
		expect(firstUnreadIndex(undefined, 12)).toBeNull();
	});
});

describe('fetchReads', () => {
	it('queries the member folder by shortname and maps the records', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					shortname: 'abc',
					subpath: '/reads/alice',
					attributes: {
						payload: {
							body: { thread_subpath: '/c/pub/x', seen: 4, read_at: '2026-11-16T10:00:00.000Z' }
						}
					}
				}
			],
			total: 1
		});
		const m = await fetchReads('alice', ['abc', 'missing', '']);
		expect(h.client.query).toHaveBeenCalledOnce();
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			subpath: '/reads/alice',
			exact_subpath: true,
			filter_shortnames: ['abc', 'missing'],
			retrieve_json_payload: true
		});
		expect([...m.keys()]).toEqual(['abc']);
		expect(m.get('abc')).toMatchObject({ key: 'abc', threadSubpath: '/c/pub/x', seen: 4 });
		expect(m.get('abc')!.readAt.toISOString()).toBe('2026-11-16T10:00:00.000Z');
	});
	it('ignores empty keys and does not query when none remain', async () => {
		expect((await fetchReads('alice', ['', ''])).size).toBe(0);
		expect(h.client.query).not.toHaveBeenCalled();
	});
});

describe('readAt: the record looked up by the thread path, before the thread is read', () => {
	const PATH = '/c/pub/general/t1';
	const record = (key: string, thread_subpath = PATH, seen = 4) => ({
		shortname: key,
		subpath: '/reads/alice',
		attributes: {
			payload: { body: { thread_subpath, seen, read_at: '2026-11-16T10:00:00.000Z' } }
		}
	});
	const byPath = {
		subpath: '/reads/alice',
		exact_subpath: true,
		search: '@payload.body.thread_subpath:' + PATH,
		retrieve_json_payload: true,
		limit: 2
	};

	it('searches the member folder by the path at once; the thread key confirms the record (one query)', async () => {
		h.client.query.mockResolvedValueOnce({ records: [record('abc')], total: 1 });
		const r = readAt('alice', PATH);
		expect(h.client.query).toHaveBeenCalledOnce();
		expect(h.client.query.mock.calls[0][0]).toEqual(byPath);
		expect(await r.forKey('abc')).toMatchObject({ key: 'abc', threadSubpath: PATH, seen: 4 });
		expect(h.client.query).toHaveBeenCalledOnce();
	});

	it("of two records at the path, the thread key's", async () => {
		h.client.query.mockResolvedValueOnce({
			records: [record('old', PATH, 9), record('abc', PATH, 2)],
			total: 2
		});
		expect(await readAt('alice', PATH).forKey('abc')).toMatchObject({ key: 'abc', seen: 2 });
		expect(h.client.query).toHaveBeenCalledOnce();
	});

	it("another thread's record at the path (a thread posted again under that name), none there (a moved thread's record names its old path), or a failed search: looked up by key", async () => {
		for (const first of [
			() => h.client.query.mockResolvedValueOnce({ records: [record('old')], total: 1 }),
			() => h.client.query.mockResolvedValueOnce({ records: [], total: 0 }),
			() => h.client.query.mockRejectedValueOnce(new Error('search refused'))
		]) {
			h.client.query.mockReset();
			first();
			h.client.query.mockResolvedValueOnce({
				records: [record('abc', '/c/pub/old_place/t1', 7)],
				total: 1
			});
			const rec = await readAt('alice', PATH).forKey('abc');
			expect(rec).toMatchObject({ key: 'abc', threadSubpath: '/c/pub/old_place/t1', seen: 7 });
			expect(h.client.query).toHaveBeenCalledTimes(2);
			expect(h.client.query.mock.calls[1][0]).toMatchObject({
				subpath: '/reads/alice',
				filter_shortnames: ['abc']
			});
		}
	});

	it('no record at the path nor by key: null', async () => {
		expect(await readAt('alice', PATH).forKey('abc')).toBeNull();
		expect(h.client.query).toHaveBeenCalledTimes(2);
	});

	it('a failed lookup by key rejects (the page reads it as no record, as before)', async () => {
		const err = new Error('down');
		h.client.query.mockResolvedValueOnce({ records: [], total: 0 }).mockRejectedValueOnce(err);
		await expect(readAt('alice', PATH).forKey('abc')).rejects.toBe(err);
	});

	it('a path that is not shortnames (a mistyped URL) never reaches a search: by key only', async () => {
		for (const path of [
			'/c/pub/general/a b',
			'/c/pub/general/x|y',
			'c/pub/general/t1',
			'/c//t1',
			''
		]) {
			h.client.query.mockReset();
			h.client.query.mockResolvedValue({ records: [], total: 0 });
			const r = readAt('alice', path);
			expect(h.client.query).not.toHaveBeenCalled();
			await r.forKey('abc');
			expect(h.client.query).toHaveBeenCalledOnce();
			expect(h.client.query.mock.calls[0][0]).toMatchObject({ filter_shortnames: ['abc'] });
		}
	});

	it('an Arabic thread name is a shortname: searched', () => {
		readAt('alice', '/c/pub/عام/سؤال_1');
		expect(h.client.query.mock.calls[0][0].search).toBe(
			'@payload.body.thread_subpath:/c/pub/عام/سؤال_1'
		);
	});

	it('an empty key (a thread without a uuid): null, nothing more read', async () => {
		h.client.query.mockResolvedValueOnce({ records: [record('abc')], total: 1 });
		expect(await readAt('alice', PATH).forKey('')).toBeNull();
		expect(h.client.query).toHaveBeenCalledOnce();
	});
});

describe('joinedAt', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		forgetProfile();
	});

	it('is the creation time of the profile entry, null without one', async () => {
		h.client.getEntry.mockResolvedValueOnce({ created_at: '2026-11-01T08:00:00.000000' });
		expect(await joinedAt('alice')).toEqual(new Date('2026-11-01T08:00:00.000'));
		expect(h.client.getEntry).toHaveBeenCalledWith('content', '/profiles/alice', 'profile', {
			attachments: true
		});
		h.client.getEntry.mockResolvedValueOnce(null);
		expect(await joinedAt('bob')).toBeNull();
	});

	it('shares the one read of the memoized profile', async () => {
		h.client.getEntry.mockResolvedValue({
			created_at: '2026-11-01T08:00:00.000000',
			payload: { body: { displayname: 'Alice' } }
		});
		const [p, at] = await Promise.all([getProfile('alice'), joinedAt('alice')]);
		expect(p?.displayname).toBe('Alice');
		expect(at).toEqual(new Date('2026-11-01T08:00:00.000'));
		expect(await joinedAt('alice')).toEqual(new Date('2026-11-01T08:00:00.000'));
		expect(h.client.getEntry).toHaveBeenCalledTimes(1);
	});

	it('sends nothing after primeProfiles read the user', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					resource_type: 'content',
					shortname: 'profile',
					subpath: 'profiles/alice',
					attributes: {
						created_at: '2026-11-02T09:00:00.000000',
						payload: { body: { displayname: 'Alice' } }
					}
				}
			],
			total: 1
		});
		await primeProfiles(['alice']);
		expect(await joinedAt('alice')).toEqual(new Date('2026-11-02T09:00:00.000'));
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.query).toHaveBeenCalledTimes(1);
	});
});

describe('seenWriter', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('keeps the highest seen and writes once', async () => {
		const w = seenWriter('alice');
		const t = thr();
		w.see(t, 5);
		w.see(t, 3);
		await w.flush();
		expect(h.client.create).toHaveBeenCalledOnce();
		const [rt, sub, short, attrs] = h.client.create.mock.calls[0] as unknown as [
			string,
			string,
			string,
			{ payload: { schema_shortname: string; body: Record<string, unknown> } }
		];
		expect([rt, sub, short]).toEqual([
			'content',
			'/reads/alice',
			'3f2a1b00aaaa4c4c8d8d0123456789ab'
		]);
		expect(attrs.payload.schema_shortname).toBe('read_record');
		// the thread's own full path, as follow records store it
		expect(attrs.payload.body).toMatchObject({ seen: 5, thread_subpath: '/c/pub/general/t1' });
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('flush reports whether it wrote', async () => {
		const w = seenWriter('alice');
		expect(await w.flush()).toBe(false); // nothing seen
		w.see(thr(), 2);
		expect(await w.flush()).toBe(true); // created
		w.see(thr(), 2);
		expect(await w.flush()).toBe(false); // nothing new: no request at all
		w.see(thr(), 3);
		expect(await w.flush()).toBe(true); // patched upward
		// a write the writer's own timer made since the last flush counts too
		w.see(thr(), 4);
		await vi.advanceTimersByTimeAsync(3000);
		expect(h.client.patch).toHaveBeenCalledTimes(2);
		expect(await w.flush()).toBe(true);
		expect(await w.flush()).toBe(false);
	});

	it('repairs a record that still names the category folder (written before the fix)', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					shortname: '3f2a1b00aaaa4c4c8d8d0123456789ab',
					attributes: {
						payload: {
							body: { thread_subpath: '/c/pub/general', seen: 8, read_at: '2026-11-01T00:00:00Z' }
						}
					}
				}
			],
			total: 1
		});
		const w = seenWriter('alice');
		w.see(thr(), 0); // opening the thread
		expect(await w.flush()).toBe(true);
		const body = (
			h.client.patch.mock.calls[0] as unknown as [
				string,
				string,
				string,
				{ payload: { body: Record<string, unknown> } }
			]
		)[3].payload.body;
		expect(body).toMatchObject({ seen: 8, thread_subpath: '/c/pub/general/t1' });
	});

	it('two see calls 100ms apart under a 3000ms delay make one write', async () => {
		const w = seenWriter('alice', { delayMs: 3000 });
		const t = thr();
		w.see(t, 2);
		await vi.advanceTimersByTimeAsync(100);
		w.see(t, 4);
		await vi.advanceTimersByTimeAsync(3000);
		await w.flush();
		expect(h.client.create).toHaveBeenCalledTimes(1);
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('patches after the first write, only upward, and refreshes the subpath', async () => {
		const w = seenWriter('alice');
		w.see(thr(), 2);
		await w.flush();
		w.see(thr(), 2);
		await w.flush();
		expect(h.client.patch).not.toHaveBeenCalled();
		w.see(thr(), 6);
		await w.flush();
		expect(h.client.patch).toHaveBeenCalledOnce();
		w.see(thr(undefined, '/c/mem/lounge'), 6);
		await w.flush();
		expect(h.client.patch).toHaveBeenCalledTimes(2);
		const body = (
			h.client.patch.mock.calls[1] as unknown as [
				string,
				string,
				string,
				{ payload: { body: Record<string, unknown> } }
			]
		)[3].payload.body;
		expect(body).toMatchObject({ seen: 6, thread_subpath: '/c/mem/lounge/t1' });
	});

	it('patches (never lowers) a record that already exists', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					shortname: '3f2a1b00aaaa4c4c8d8d0123456789ab',
					attributes: {
						payload: {
							body: {
								thread_subpath: '/c/pub/general/t1',
								seen: 8,
								read_at: '2026-11-01T00:00:00Z'
							}
						}
					}
				}
			],
			total: 1
		});
		const w = seenWriter('alice');
		w.see(thr(), 5);
		await w.flush();
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('refuses a thread without a uuid', async () => {
		const w = seenWriter('alice');
		w.see(thr(''), 5);
		await w.flush();
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('retries a failed write on a backed-off timer, with the highest seen', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.client.create.mockRejectedValueOnce(new Error('network'));
		const w = seenWriter('alice', { delayMs: 1000 });
		w.see(thr(), 4);
		await vi.advanceTimersByTimeAsync(1000);
		expect(h.client.create).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalled();
		w.see(thr(), 6);
		await vi.advanceTimersByTimeAsync(1000); // the see() timer
		expect(h.client.create).toHaveBeenCalledTimes(1 + 1);
		const body = (
			h.client.create.mock.calls[1] as unknown as [
				string,
				string,
				string,
				{ payload: { body: { seen: number } } }
			]
		)[3].payload.body;
		expect(body.seen).toBe(6);
		warn.mockRestore();
	});

	it('keeps retrying with no new see() call', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.client.create.mockRejectedValueOnce(new Error('network'));
		const w = seenWriter('alice', { delayMs: 1000 });
		w.see(thr(), 4);
		await vi.advanceTimersByTimeAsync(1000);
		expect(h.client.create).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(2000);
		expect(h.client.create).toHaveBeenCalledTimes(2);
		expect(w).toBeDefined();
		warn.mockRestore();
	});

	describe('know: the record the page read when the visit began', () => {
		const mine = (seen: number, threadSubpath = '/c/pub/general/t1'): ReadRecord => ({
			key: '3f2a1b00aaaa4c4c8d8d0123456789ab',
			threadSubpath,
			seen,
			readAt: daysAgo(1)
		});

		it('is used instead of a lookup: opening writes nothing, a later reply patches it', async () => {
			const w = seenWriter('alice');
			w.know(thr(), mine(3));
			w.see(thr(), 0); // opening the thread
			expect(await w.flush()).toBe(false);
			w.see(thr(), 5);
			expect(await w.flush()).toBe(true);
			expect(h.client.query).not.toHaveBeenCalled();
			expect(h.client.create).not.toHaveBeenCalled();
			expect(h.client.patch).toHaveBeenCalledOnce();
		});

		it('none (null): the first write creates it without a lookup', async () => {
			const w = seenWriter('alice');
			w.know(thr(), null);
			w.see(thr(), 0);
			expect(await w.flush()).toBe(true);
			expect(h.client.query).not.toHaveBeenCalled();
			expect(h.client.create).toHaveBeenCalledOnce();
			// and after it, it is known: the next write patches
			w.see(thr(), 2);
			await w.flush();
			expect(h.client.patch).toHaveBeenCalledOnce();
		});

		it('a record still naming the category folder is repaired on the first write', async () => {
			const w = seenWriter('alice');
			w.know(thr(), mine(4, '/c/pub/general'));
			w.see(thr(), 0);
			await w.flush();
			expect(h.client.query).not.toHaveBeenCalled();
			const body = (
				h.client.patch.mock.calls[0] as unknown as [
					string,
					string,
					string,
					{ payload: { body: Record<string, unknown> } }
				]
			)[3].payload.body;
			expect(body).toMatchObject({ seen: 4, thread_subpath: '/c/pub/general/t1' });
		});

		it('never lowers what the writer knows: an older read (or none) after its own write changes nothing', async () => {
			const w = seenWriter('alice');
			w.know(thr(), null);
			w.see(thr(), 6);
			await w.flush(); // created at 6
			w.know(thr(), mine(2)); // read before that write landed
			w.know(thr(), null);
			w.see(thr(), 4);
			expect(await w.flush()).toBe(false);
			expect(h.client.create).toHaveBeenCalledOnce();
			expect(h.client.patch).not.toHaveBeenCalled();
		});

		it('takes a higher seen written elsewhere (another tab): no patch below it', async () => {
			const w = seenWriter('alice');
			w.know(thr(), mine(2));
			w.know(thr(), mine(9));
			w.see(thr(), 5);
			expect(await w.flush()).toBe(false);
			expect(h.client.patch).not.toHaveBeenCalled();
		});

		it('a create refused after none was read (another tab created it) patches upward', async () => {
			const key = '3f2a1b00aaaa4c4c8d8d0123456789ab';
			h.client.create.mockRejectedValueOnce(new Error('entry already exists'));
			h.client.query.mockResolvedValueOnce({
				records: [
					{
						shortname: key,
						attributes: {
							payload: {
								body: {
									thread_subpath: '/c/pub/general/t1',
									seen: 3,
									read_at: '2026-11-01T00:00:00Z'
								}
							}
						}
					}
				],
				total: 1
			});
			const w = seenWriter('alice');
			w.know(thr(), null);
			w.see(thr(), 7);
			expect(await w.flush()).toBe(true);
			expect(h.client.query).toHaveBeenCalledOnce();
			const body = (
				h.client.patch.mock.calls[0] as unknown as [
					string,
					string,
					string,
					{ payload: { body: { seen: number } } }
				]
			)[3].payload.body;
			expect(body.seen).toBe(7);
		});
	});

	it('a lost create race patches the record that won, with the max seen', async () => {
		const key = '3f2a1b00aaaa4c4c8d8d0123456789ab';
		h.client.create.mockRejectedValueOnce(new Error('entry already exists'));
		h.client.query
			.mockResolvedValueOnce({ records: [], total: 0 }) // first look: none yet
			.mockResolvedValueOnce({
				records: [
					{
						shortname: key,
						attributes: {
							payload: {
								body: {
									thread_subpath: '/c/pub/general/t1',
									seen: 9,
									read_at: '2026-11-01T00:00:00Z'
								}
							}
						}
					}
				],
				total: 1
			});
		const w = seenWriter('alice');
		w.see(thr(), 5);
		await w.flush();
		expect(h.client.patch).not.toHaveBeenCalled(); // 9 already stored, 5 never lowers it
		w.see(thr(), 12);
		await w.flush();
		const body = (
			h.client.patch.mock.calls[0] as unknown as [
				string,
				string,
				string,
				{ payload: { body: { seen: number } } }
			]
		)[3].payload.body;
		expect(body.seen).toBe(12);
	});
});
