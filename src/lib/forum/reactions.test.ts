import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PostRef, Reaction } from '$lib/model/types';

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

import { DmartError } from '$lib/dmart/client';
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));

import {
	listReactions,
	listThreadReactions,
	reactionsOf,
	summarize,
	threadOf,
	setReaction,
	threadReactions
} from './reactions';

const post: PostRef = { subpath: '/c/pub/general', shortname: 't1' };
const AT = '/c/pub/general/t1';

/** An attachment record as dmart's attachments query returns it. */
const rec = (owner: string, shortname: string, kind = shortname.slice(owner.length + 1)) => ({
	resource_type: 'reaction',
	shortname,
	subpath: 'c/pub/general/t1',
	attributes: { owner_shortname: owner, payload: { content_type: 'json', body: { kind } } }
});

/** The same, on any post (`subpath` as dmart returns it: no leading slash). */
const recAt = (subpath: string, owner: string, shortname: string) => ({
	...rec(owner, shortname),
	subpath
});

beforeEach(() => {
	vi.clearAllMocks();
	h.session.user = { shortname: 'alice' };
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

describe('summarize', () => {
	const rs: Reaction[] = [
		{ owner: 'bob', kind: 'love' },
		{ owner: 'alice', kind: 'like' },
		{ owner: 'bob', kind: 'like' },
		{ owner: 'carol', kind: 'like' },
		{ owner: 'dave', kind: 'retired_kind' }
	];

	it('counts per kind, marks mine, and keeps the order of kinds', () => {
		expect(summarize(rs, 'alice', ['love', 'like', 'laugh'])).toEqual([
			{ kind: 'love', count: 1, mine: false, users: ['bob'] },
			{ kind: 'like', count: 3, mine: true, users: ['alice', 'bob', 'carol'] },
			{ kind: 'laugh', count: 0, mine: false, users: [] }
		]);
	});

	it('marks nothing as mine when signed out, and counts each user once per kind', () => {
		const dup = [...rs, { owner: 'bob', kind: 'like' }];
		const like = summarize(dup, null, ['like'])[0];
		expect(like).toEqual({ kind: 'like', count: 3, mine: false, users: ['alice', 'bob', 'carol'] });
	});
});

describe('listReactions', () => {
	it('reads the reaction attachments of exactly this post', async () => {
		h.client.query.mockResolvedValue({
			records: [rec('bob', 'bob_like'), rec('سعيد_1', 'سعيد_1_love')],
			total: -1
		});
		expect(await listReactions(post)).toEqual([
			{ owner: 'bob', kind: 'like' },
			{ owner: 'سعيد_1', kind: 'love' }
		]);
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				type: 'attachments',
				subpath: AT,
				exact_subpath: true,
				filter_types: ['reaction']
			})
		);
	});

	it('takes the kind from the address and drops reactions filed under someone else’s name', async () => {
		h.client.query.mockResolvedValue({
			records: [rec('bob', 'bob_like', 'love'), rec('mallory', 'alice_like', 'like')],
			total: -1
		});
		expect(await listReactions(post)).toEqual([{ owner: 'bob', kind: 'like' }]);
	});
});

describe('setReaction', () => {
	// dmart's answers, as the client turns a /managed/request failure (430 envelope) into a DmartError
	const taken = () => new DmartError('attachment exists', 400, 'request', 400);
	const gone = () => new DmartError('attachment not found', 220, 'request', 400);
	const goneByName = () => new DmartError('reaction not found', 404, 'request', 400);
	const refused = () => new DmartError('not allowed to update attachment', 47, 'request', 400);

	it('on: creates alice_like, without reading the post’s reactions first', async () => {
		await setReaction(post, 'like', true);
		expect(h.client.query).not.toHaveBeenCalled();
		expect(h.client.remove).not.toHaveBeenCalled();
		expect(h.client.create).toHaveBeenCalledTimes(1);
		expect(h.client.create).toHaveBeenCalledWith('reaction', AT, 'alice_like', {
			is_active: true,
			payload: { content_type: 'json', body: { kind: 'like' } }
		});
	});

	it('off: removes alice_like, without reading first', async () => {
		await setReaction(post, 'like', false);
		expect(h.client.query).not.toHaveBeenCalled();
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.remove).toHaveBeenCalledTimes(1);
		expect(h.client.remove).toHaveBeenCalledWith('reaction', AT, 'alice_like');
	});

	it('on: a reaction that already exists (another tab) is a success', async () => {
		h.client.create.mockRejectedValueOnce(taken());
		await expect(setReaction(post, 'like', true)).resolves.toBeUndefined();
	});

	it('off: a reaction that is already gone is a success', async () => {
		h.client.remove.mockRejectedValueOnce(gone());
		await expect(setReaction(post, 'like', false)).resolves.toBeUndefined();
		h.client.remove.mockRejectedValueOnce(goneByName());
		await expect(setReaction(post, 'like', false)).resolves.toBeUndefined();
	});

	it('any other failure is thrown', async () => {
		h.client.create.mockRejectedValueOnce(refused());
		await expect(setReaction(post, 'like', true)).rejects.toThrow('not allowed');
		h.client.remove.mockRejectedValueOnce(refused());
		await expect(setReaction(post, 'like', false)).rejects.toThrow('not allowed');
		// "exists" is no success for a delete, nor "not found" for a create
		h.client.remove.mockRejectedValueOnce(taken());
		await expect(setReaction(post, 'like', false)).rejects.toThrow('exists');
		h.client.create.mockRejectedValueOnce(gone());
		await expect(setReaction(post, 'like', true)).rejects.toThrow('not found');
		h.client.create.mockRejectedValueOnce(new Error('Network error'));
		await expect(setReaction(post, 'like', true)).rejects.toThrow('Network error');
	});

	it('rejects without a network call when signed out', async () => {
		h.session.user = null;
		await expect(setReaction(post, 'like', true)).rejects.toThrow();
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.remove).not.toHaveBeenCalled();
	});
});

describe('threadOf', () => {
	it('is the thread itself for a thread, and the parent thread for a reply', () => {
		expect(threadOf(post)).toEqual(post);
		expect(threadOf({ subpath: '/c/pub/general/t1', shortname: 'r7' })).toEqual(post);
		expect(threadOf({ subpath: 'c/mem/club/t2', shortname: 'r1' })).toEqual({
			subpath: '/c/mem/club',
			shortname: 't2'
		});
	});
});

describe('listThreadReactions', () => {
	it('reads the whole thread’s reactions in one query and groups them by post', async () => {
		h.client.query.mockResolvedValue({
			records: [
				recAt('c/pub/general/t1', 'bob', 'bob_like'),
				recAt('c/pub/general/t1/r1', 'carol', 'carol_love'),
				recAt('c/pub/general/t1/r1', 'bob', 'bob_like'),
				recAt('c/pub/general/t1/r2', 'mallory', 'alice_like') // filed under someone else's name
			],
			total: -1
		});
		const all = await listThreadReactions(post);
		expect(h.client.query).toHaveBeenCalledTimes(1);
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				type: 'attachments',
				subpath: AT,
				exact_subpath: false,
				filter_types: ['reaction'],
				offset: 0
			})
		);
		expect(reactionsOf(all, post)).toEqual([{ owner: 'bob', kind: 'like' }]);
		expect(reactionsOf(all, { subpath: AT, shortname: 'r1' })).toEqual([
			{ owner: 'carol', kind: 'love' },
			{ owner: 'bob', kind: 'like' }
		]);
		expect(reactionsOf(all, { subpath: AT, shortname: 'r2' })).toEqual([]);
		expect(reactionsOf(undefined, post)).toEqual([]);
	});

	it('pages through a thread with more reactions than one query returns', async () => {
		const full = Array.from({ length: 1000 }, (_, i) =>
			recAt('c/pub/general/t1', `u${i}`, `u${i}_like`)
		);
		h.client.query.mockResolvedValueOnce({ records: full, total: -1 }).mockResolvedValueOnce({
			records: [recAt('c/pub/general/t1', 'zed', 'zed_like')],
			total: -1
		});
		const all = await listThreadReactions(post);
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(h.client.query).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 1000 }));
		expect(reactionsOf(all, post)).toHaveLength(1001);
	});
});

describe('threadReactions (shared cache entry)', () => {
	it('N bars on one thread cause one query', async () => {
		const t: PostRef = { subpath: '/c/pub/general', shortname: 'shared1' };
		const replies: PostRef[] = Array.from({ length: 20 }, (_, i) => ({
			subpath: '/c/pub/general/shared1',
			shortname: `r${i}`
		}));
		h.client.query.mockResolvedValue({
			records: [
				recAt('c/pub/general/shared1', 'bob', 'bob_like'),
				recAt('c/pub/general/shared1/r3', 'carol', 'carol_love')
			],
			total: -1
		});
		const bars = [t, ...replies].map((p) => threadReactions(p));
		expect(new Set(bars).size).toBe(1);
		await vi.waitFor(() => expect(bars[0].data).toBeDefined());
		expect(h.client.query).toHaveBeenCalledTimes(1);
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({ subpath: '/c/pub/general/shared1', exact_subpath: false })
		);
		expect(reactionsOf(bars[0].data, t)).toEqual([{ owner: 'bob', kind: 'like' }]);
		expect(reactionsOf(bars[0].data, replies[3])).toEqual([{ owner: 'carol', kind: 'love' }]);
	});

	it('another thread gets its own entry', () => {
		const a = threadReactions({ subpath: '/c/pub/general', shortname: 'shared2' });
		const b = threadReactions({ subpath: '/c/pub/general', shortname: 'shared3' });
		expect(a).not.toBe(b);
	});
});
