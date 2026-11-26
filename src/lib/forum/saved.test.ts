import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DmartError } from '$lib/dmart/client';
import type { Reply, SavedRecord, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		create: vi.fn(async () => ({})),
		remove: vi.fn(async () => {})
	},
	invalidate: vi.fn(),
	threadsByRef: vi.fn()
}));

vi.mock('$lib/dmart/client', async (orig) => ({
	DmartError: (await orig<typeof import('$lib/dmart/client')>()).DmartError,
	...h.client
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate, cached: vi.fn() }));
vi.mock('./threads', () => ({ threadsByRef: h.threadsByRef }));

import {
	SAVED_PAGE,
	listSaved,
	resolveSaved,
	savedKeys,
	savedKindOf,
	savedPage,
	setSaved,
	toSaved,
	unsave
} from './saved';

const UUID = '01234567-89AB-cdef-0123-456789abcdef';
const KEY = '0123456789abcdef0123456789abcdef';

const thread = (uuid = UUID): Thread => ({
	uuid,
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'bob',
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

const reply = (uuid = UUID): Reply => ({
	uuid,
	ref: { subpath: '/c/pub/general/t1', shortname: 'r1' },
	shortname: 'r1',
	thread: { subpath: '/c/pub/general', shortname: 't1' },
	owner: 'carol',
	createdAt: new Date(0),
	updatedAt: new Date(0),
	body: { body: 'R', quote_of: null, parent: null, deleted: false }
});

const saved = (
	key: string,
	shortname: string,
	kind: 'thread' | 'reply' = 'thread'
): SavedRecord => ({
	key,
	postSubpath: kind === 'thread' ? '/c/pub/general' : '/c/pub/general/t1',
	postShortname: shortname,
	kind,
	savedAt: new Date(0)
});

/** A post as a scope query returns it. */
const postRec = (
	uuid: string,
	subpath: string,
	shortname: string,
	schema: string,
	body: Record<string, unknown>
) => ({
	resource_type: 'content',
	uuid,
	subpath,
	shortname,
	attributes: {
		owner_shortname: 'carol',
		created_at: '2026-01-01T00:00:00',
		updated_at: '2026-01-01T00:00:00',
		payload: { schema_shortname: schema, body }
	}
});

beforeEach(() => {
	vi.clearAllMocks();
	h.client.query.mockResolvedValue({ records: [], total: 0 });
	h.threadsByRef.mockResolvedValue([]);
});

describe('savedKindOf', () => {
	it('tells a reply (it knows its thread) from a thread', () => {
		expect(savedKindOf(thread())).toBe('thread');
		expect(savedKindOf(reply())).toBe('reply');
	});
});

describe('toSaved', () => {
	it('reads a stored record', () => {
		expect(
			toSaved({
				shortname: KEY,
				attributes: {
					payload: {
						body: {
							post_subpath: '/c/pub/general/t1',
							post_shortname: 'r1',
							kind: 'reply',
							saved_at: '2026-03-01T00:00:00.000Z'
						}
					}
				}
			})
		).toEqual({
			key: KEY,
			postSubpath: '/c/pub/general/t1',
			postShortname: 'r1',
			kind: 'reply',
			savedAt: new Date('2026-03-01T00:00:00.000Z')
		});
	});

	it('drops a record without the post, and tolerates a bad date', () => {
		expect(toSaved({ shortname: KEY, attributes: { payload: { body: {} } } })).toBeNull();
		expect(toSaved(null)).toBeNull();
		const r = toSaved({
			shortname: KEY,
			attributes: { payload: { body: { post_subpath: '/c', post_shortname: 'x', saved_at: 'no' } } }
		});
		expect(r?.savedAt.getTime()).toBe(0);
		expect(r?.kind).toBe('thread');
	});
});

describe('setSaved', () => {
	it('creates the record under /saved/<member>, keyed by the uuid, then invalidates the folder', async () => {
		await setSaved('alice', reply(), true);
		const [rt, sp, sn, attrs] = h.client.create.mock.calls[0] as unknown as [
			string,
			string,
			string,
			{ payload: { schema_shortname: string; body: Record<string, unknown> } }
		];
		expect([rt, sp, sn]).toEqual(['content', '/saved/alice', KEY]);
		expect(attrs.payload.schema_shortname).toBe('saved_record');
		expect(attrs.payload.body).toMatchObject({
			post_subpath: '/c/pub/general/t1',
			post_shortname: 'r1',
			kind: 'reply'
		});
		expect(typeof attrs.payload.body.saved_at).toBe('string');
		expect(h.invalidate).toHaveBeenCalledWith('/saved/alice');
	});

	it('records a thread with its category subpath', async () => {
		await setSaved('alice', thread(), true);
		const attrs = (
			h.client.create.mock.calls[0] as unknown as [
				string,
				string,
				string,
				{ payload: { body: Record<string, unknown> } }
			]
		)[3];
		expect(attrs.payload.body).toMatchObject({
			post_subpath: '/c/pub/general',
			post_shortname: 't1',
			kind: 'thread'
		});
	});

	it('unsaves by deleting the record', async () => {
		await setSaved('alice', thread(), false);
		expect(h.client.remove).toHaveBeenCalledWith('content', '/saved/alice', KEY);
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('writes nothing for a post without a uuid', async () => {
		await setSaved('alice', thread(''), true);
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.invalidate).not.toHaveBeenCalled();
	});

	it('a save of a saved post and an unsave of a gone one are successes', async () => {
		h.client.create.mockRejectedValueOnce(new DmartError('Shortname already exists', 400));
		await expect(setSaved('alice', thread(), true)).resolves.toBeUndefined();
		h.client.remove.mockRejectedValueOnce(new DmartError('not found', 220));
		await expect(setSaved('alice', thread(), false)).resolves.toBeUndefined();
	});

	it('throws any other refusal (a forum that needs an update)', async () => {
		h.client.create.mockRejectedValueOnce(new DmartError('no create access', 401));
		await expect(setSaved('alice', thread(), true)).rejects.toThrow('no create access');
	});
});

describe('unsave', () => {
	it('deletes by key; a gone record is a success', async () => {
		await unsave('alice', KEY);
		expect(h.client.remove).toHaveBeenCalledWith('content', '/saved/alice', KEY);
		h.client.remove.mockRejectedValueOnce(new DmartError('missing', 404, 'db', 404));
		await expect(unsave('alice', KEY)).resolves.toBeUndefined();
		expect(h.invalidate).toHaveBeenCalledWith('/saved/alice');
	});
});

describe('savedKeys', () => {
	it('reads every key, a full page at a time', async () => {
		const page = (n: number, from: number) =>
			Array.from({ length: n }, (_, i) => ({ shortname: `k${from + i}` }));
		h.client.query
			.mockResolvedValueOnce({ records: page(1000, 0), total: 1500 })
			.mockResolvedValueOnce({ records: page(500, 1000), total: 1500 });
		const keys = await savedKeys('alice');
		expect(keys.size).toBe(1500);
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(h.client.query.mock.calls[1][0]).toMatchObject({
			subpath: '/saved/alice',
			exact_subpath: true,
			offset: 1000
		});
	});
});

describe('listSaved', () => {
	it('asks for one page of the member’s records, newest first', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					shortname: KEY,
					attributes: {
						payload: {
							body: { post_subpath: '/c/pub/general', post_shortname: 't1', kind: 'thread' }
						}
					}
				}
			],
			total: 41
		});
		const out = await listSaved('alice', 20);
		expect(out.total).toBe(41);
		expect(out.records.map((r) => r.key)).toEqual([KEY]);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			subpath: '/saved/alice',
			exact_subpath: true,
			filter_schema_names: ['saved_record'],
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: SAVED_PAGE,
			offset: 20
		});
	});
});

describe('resolveSaved', () => {
	const T2 = 'aaaaaaaa-0000-0000-0000-000000000002';
	const R1 = 'aaaaaaaa-0000-0000-0000-000000000003';
	const key = (u: string) => u.replace(/-/g, '');

	it('finds each post by name in the scopes and confirms it by uuid', async () => {
		h.client.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/c/mem'
				? // the thread moved from pub to mem since it was saved
					{
						records: [
							postRec(UUID, 'c/mem/general', 't1', 'thread_discussion', { title: 'Moved' }),
							postRec(R1, 'c/mem/general/t1', 'r1', 'reply', { body: 'Hello' })
						],
						total: 2
					}
				: // a namesake of t2 elsewhere, with another uuid
					{
						records: [postRec(UUID.replace('0', 'f'), 'c/pub/other', 't2', 'thread_x', {})],
						total: 1
					}
		);
		h.threadsByRef.mockResolvedValue([
			{
				...thread(),
				ref: { subpath: '/c/mem/general', shortname: 't1' },
				body: { ...thread().body, title: 'Moved' }
			}
		]);
		const items = await resolveSaved(
			[saved(KEY, 't1'), saved(key(R1), 'r1', 'reply'), saved(key(T2), 't2')],
			['/c/pub', '/c/mem']
		);
		expect(items[0].post).toMatchObject({ kind: 'thread', thread: { body: { title: 'Moved' } } });
		expect(items[1].post).toMatchObject({ kind: 'reply', title: 'Moved', category: 'general' });
		expect(items[2].post).toBeNull();
		// one query per scope, by name
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			filter_shortnames: ['t1', 'r1', 't2']
		});
	});

	it('a deleted post, and a reply whose thread is gone or deleted, are no longer available', async () => {
		h.client.query.mockResolvedValue({
			records: [
				postRec(UUID, 'c/pub/general', 't1', 'thread_discussion', { title: 'T', deleted: true }),
				postRec(R1, 'c/pub/general/t9', 'r1', 'reply', { body: 'orphan' })
			],
			total: 2
		});
		h.threadsByRef.mockResolvedValue([]);
		const items = await resolveSaved([saved(KEY, 't1'), saved(key(R1), 'r1', 'reply')], ['/c/pub']);
		expect(items.map((i) => i.post)).toEqual([null, null]);
	});

	it('queries nothing without readable scopes', async () => {
		const items = await resolveSaved([saved(KEY, 't1')], []);
		expect(items).toEqual([{ record: saved(KEY, 't1'), post: null }]);
		expect(h.client.query).not.toHaveBeenCalled();
	});
});

describe('savedPage', () => {
	it('says where the next page starts and how many remain', async () => {
		const recs = Array.from({ length: SAVED_PAGE }, (_, i) => ({
			shortname: `k${i}`,
			attributes: { payload: { body: { post_subpath: '/c/pub/general', post_shortname: `t${i}` } } }
		}));
		h.client.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/saved/alice' ? { records: recs, total: 45 } : { records: [], total: 0 }
		);
		const p = await savedPage('alice', ['/c/pub'], 20);
		expect(p.items).toHaveLength(SAVED_PAGE);
		expect(p.next).toBe(40);
		expect(p.remaining).toBe(5);
		h.client.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/saved/alice'
				? { records: recs.slice(0, 5), total: 45 }
				: { records: [], total: 0 }
		);
		expect((await savedPage('alice', ['/c/pub'], 40)).next).toBeNull();
	});
});
