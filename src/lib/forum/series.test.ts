import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DmartError } from '$lib/dmart/client';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		getEntry: vi.fn(),
		create: vi.fn(),
		update: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
		remove: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {})
	},
	invalidate: vi.fn()
}));

vi.mock('$lib/dmart/client', async (orig) => ({
	DmartError: (await orig<typeof import('$lib/dmart/client')>()).DmartError,
	...h.client
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate, cached: vi.fn() }));

import {
	addToSeries,
	createSeries,
	deleteSeries,
	findSeries,
	listMySeries,
	resolveParts,
	saveSeries
} from './series';

const UUID = '01234567-89ab-cdef-0123-456789abcdef';
const KEY = '0123456789abcdef0123456789abcdef';
const UUID2 = '11234567-89ab-cdef-0123-456789abcdef';

const thread = (o: Partial<Thread> = {}): Thread =>
	({
		uuid: UUID,
		ref: { subpath: '/c/pub/general', shortname: 't1' },
		shortname: 't1',
		tier: 'pub',
		category: 'general',
		postType: 'discussion',
		owner: 'ann',
		createdAt: new Date(0),
		updatedAt: new Date(0),
		body: { title: 'T', deleted: false },
		...o
	}) as Thread;

const part1 = { category: 'general', shortname: 't1', uuid: UUID };
const part2 = { category: 'lounge', shortname: 't2', uuid: UUID2 };
const rec = (parts: unknown[], subpath = '/series/ann', shortname = 's1') => ({
	shortname,
	subpath,
	attributes: { payload: { schema_shortname: 'series', body: { title: 'A guide', parts } } }
});

beforeEach(() => {
	for (const f of Object.values(h.client)) f.mockReset();
	h.client.update.mockResolvedValue(undefined);
	h.invalidate.mockReset();
});

describe('findSeries', () => {
	it('is one query: the thread’s tag, in its author’s own folder', async () => {
		h.client.query.mockResolvedValue({ records: [rec([part1])], total: 1 });
		const s = await findSeries(thread());
		expect(h.client.query).toHaveBeenCalledTimes(1);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			subpath: '/series/ann',
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['series'],
			search: `@tags:s_${KEY}`,
			retrieve_json_payload: true
		});
		expect(s).toMatchObject({ author: 'ann', shortname: 's1', title: 'A guide', parts: [part1] });
	});
	it('asks again when a busy server fails it, never when it refuses', async () => {
		h.client.query
			.mockRejectedValueOnce(new DmartError('Database error', 430, 'db', 500))
			.mockResolvedValueOnce({ records: [rec([part1])], total: 1 });
		expect((await findSeries(thread()))?.shortname).toBe('s1');
		expect(h.client.query).toHaveBeenCalledTimes(2);
		h.client.query.mockReset();
		h.client.query.mockRejectedValue(new DmartError('no access', 401, 'auth', 401));
		await expect(findSeries(thread())).rejects.toThrow('no access');
		expect(h.client.query).toHaveBeenCalledTimes(1);
	});
	it('takes only a series that really names the thread', async () => {
		h.client.query.mockResolvedValue({
			records: [rec([part2], '/series/ann', 's0'), rec([part1], '/series/ann', 's1')],
			total: 2
		});
		expect((await findSeries(thread()))?.shortname).toBe('s1');
	});
	it('reads nothing for a thread with no key or an odd author, and finds none in an empty folder', async () => {
		expect(await findSeries(thread({ uuid: '' }))).toBeNull();
		expect(await findSeries(thread({ owner: 'a b' }))).toBeNull();
		expect(h.client.query).not.toHaveBeenCalled();
		h.client.query.mockResolvedValue({ records: [], total: 0 });
		expect(await findSeries(thread())).toBeNull();
	});
});

describe('resolveParts', () => {
	it('asks each scope once for the parts’ names and keeps the threads by uuid', async () => {
		const found = (uuid: string, shortname: string, subpath: string) => ({
			uuid,
			shortname,
			subpath,
			attributes: {
				owner_shortname: 'ann',
				payload: { schema_shortname: 'thread_discussion', body: { title: shortname } }
			}
		});
		h.client.query.mockImplementation(async (q: { subpath: string }) => ({
			records:
				q.subpath === '/c/pub'
					? [
							found(UUID, 't1', '/c/pub/elsewhere'),
							// a namesake: another thread with the same name
							found('99999999-89ab-cdef-0123-456789abcdef', 't2', '/c/pub/general')
						]
					: [found(UUID2, 't2', '/c/mem/lounge')],
			total: 1
		}));
		const map = await resolveParts({ parts: [part1, part2] }, ['/c/pub', '/c/mem']);
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			subpath: '/c/pub',
			filter_shortnames: ['t1', 't2'],
			search: '@payload.schema_shortname:thread_*'
		});
		expect([...map.keys()].sort()).toEqual([KEY, UUID2.replace(/-/g, '')].sort());
		// a thread moved to another category is still found
		expect(map.get(KEY)?.category).toBe('elsewhere');
	});
	it('reads nothing without parts or scopes', async () => {
		expect((await resolveParts({ parts: [] }, ['/c/pub'])).size).toBe(0);
		expect((await resolveParts({ parts: [part1] }, [])).size).toBe(0);
		expect(h.client.query).not.toHaveBeenCalled();
	});
});

describe('writes', () => {
	it('a new series is made untagged, then saved with its tags', async () => {
		h.client.create.mockResolvedValue({ shortname: 'abc' });
		const s = await createSeries('ann', '  A   guide ', thread());
		expect(h.client.create).toHaveBeenCalledWith('content', '/series/ann', 'auto', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'series',
				body: { title: 'A guide', parts: [part1] }
			}
		});
		expect(h.client.create.mock.calls[0][3]).not.toHaveProperty('tags');
		expect(h.client.update).toHaveBeenCalledWith('content', '/series/ann', 'abc', {
			is_active: true,
			tags: [`s_${KEY}`],
			payload: {
				content_type: 'json',
				schema_shortname: 'series',
				body: { title: 'A guide', parts: [part1] }
			}
		});
		expect(s).toMatchObject({ author: 'ann', shortname: 'abc', parts: [part1] });
		expect(h.invalidate).toHaveBeenCalledWith('/series/ann');
	});
	it('adds a thread to the series as stored now; a full or gone one says so', async () => {
		h.client.getEntry.mockResolvedValue({ shortname: 's1', ...rec([part2]).attributes });
		expect(await addToSeries('ann', 's1', thread())).toBe(true);
		expect(h.client.update.mock.calls[0][3]).toMatchObject({
			tags: [`s_${UUID2.replace(/-/g, '')}`, `s_${KEY}`],
			payload: { body: { title: 'A guide', parts: [part2, part1] } }
		});
		h.client.getEntry.mockResolvedValue(null);
		expect(await addToSeries('ann', 's1', thread())).toBe(false);
		const full = Array.from({ length: 50 }, (_, i) => ({
			...part2,
			uuid: `${String(i).padStart(8, '0')}-89ab-cdef-0123-456789abcdef`
		}));
		h.client.getEntry.mockResolvedValue({ shortname: 's1', ...rec(full).attributes });
		h.client.update.mockClear();
		expect(await addToSeries('ann', 's1', thread())).toBe(false);
		expect(h.client.update).not.toHaveBeenCalled();
	});
	it('saves and deletes', async () => {
		await saveSeries('ann', 's1', 'New name', [part2]);
		expect((h.client.update.mock.calls[0][3] as { tags: string[] }).tags).toEqual([
			`s_${UUID2.replace(/-/g, '')}`
		]);
		await deleteSeries('ann', 's1');
		expect(h.client.remove).toHaveBeenCalledWith('content', '/series/ann', 's1');
	});
	it('lists the member’s own series, newest change first', async () => {
		h.client.query.mockResolvedValue({ records: [rec([part1]), rec([], '/series/bob')], total: 2 });
		expect((await listMySeries('ann')).map((s) => s.shortname)).toEqual(['s1']);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			subpath: '/series/ann',
			exact_subpath: true,
			sort_by: 'updated_at',
			sort_type: 'descending'
		});
	});
});
