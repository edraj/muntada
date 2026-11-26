import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	move: vi.fn(),
	patch: vi.fn(),
	update: vi.fn(),
	query: vi.fn(),
	remove: vi.fn()
}));

vi.mock('$lib/dmart/client', () => ({
	...c,
	DmartError: class DmartError extends Error {}
}));

import { deleteThreadTree, moveCategoryTier, moveThreadTree } from './tree';
import type { Category, TierKey } from '$lib/model/types';

const cat = (over: Partial<Category> = {}): Category => ({
	key: 'general',
	name: { en: 'General' },
	description: {},
	icon: 'x',
	color: '#000',
	order: 1,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	...over
});

beforeEach(() => {
	Object.values(c).forEach((f) => f.mockReset());
	c.getEntry.mockResolvedValue({ shortname: 'x' });
	c.query.mockResolvedValue({ records: [], total: 0 });
});

const untouched = () => {
	// validation happens before any call: no read, and above all no write
	for (const f of Object.values(c)) expect(f).not.toHaveBeenCalled();
};

const BAD = ['', 'a/b', '../x', 'a b', 'x'.repeat(65), '__all_subpaths__/x'];

describe('tree operations refuse bad locations before touching dmart', () => {
	it.each(BAD)('deleteThreadTree: thread %j', async (thread) => {
		await expect(deleteThreadTree({ tier: 'pub', category: 'general', thread })).rejects.toThrow(
			/thread/
		);
		untouched();
	});

	it.each(BAD)('deleteThreadTree: category %j', async (category) => {
		await expect(deleteThreadTree({ tier: 'pub', category, thread: 't1' })).rejects.toThrow(
			/category/
		);
		untouched();
	});

	it('deleteThreadTree: unknown tier', async () => {
		await expect(
			deleteThreadTree({ tier: 'public' as TierKey, category: 'general', thread: 't1' })
		).rejects.toThrow(/tier/);
		await expect(
			deleteThreadTree({ tier: '' as TierKey, category: 'general', thread: 't1' })
		).rejects.toThrow(/tier/);
		untouched();
	});

	it.each(BAD)('moveThreadTree: thread %j', async (thread) => {
		await expect(
			moveThreadTree(
				{ tier: 'pub', category: 'general', thread },
				{ tier: 'mem', category: 'lounge' }
			)
		).rejects.toThrow(/thread/);
		untouched();
	});

	it.each(BAD)('moveThreadTree: destination category %j', async (category) => {
		await expect(
			moveThreadTree({ tier: 'pub', category: 'general', thread: 't1' }, { tier: 'mem', category })
		).rejects.toThrow(/category/);
		untouched();
	});

	it('moveThreadTree: unknown tiers', async () => {
		await expect(
			moveThreadTree(
				{ tier: 'c' as TierKey, category: 'general', thread: 't1' },
				{ tier: 'mem', category: 'lounge' }
			)
		).rejects.toThrow(/tier/);
		await expect(
			moveThreadTree(
				{ tier: 'pub', category: 'general', thread: 't1' },
				{ tier: 'pub/x' as TierKey, category: 'lounge' }
			)
		).rejects.toThrow(/tier/);
		untouched();
	});

	it.each(BAD)('moveCategoryTier: key %j', async (key) => {
		await expect(moveCategoryTier(cat({ key }), 'mem')).rejects.toThrow(/category/);
		untouched();
	});

	it('moveCategoryTier: unknown tiers', async () => {
		await expect(moveCategoryTier(cat(), 'everyone' as TierKey)).rejects.toThrow(/tier/);
		await expect(moveCategoryTier(cat({ tier: '' as TierKey }), 'mem')).rejects.toThrow(/tier/);
		untouched();
	});

	it('accepts Arabic shortnames', async () => {
		await deleteThreadTree({ tier: 'pub', category: 'عام', thread: 'سعيد_1' });
		expect(c.remove).toHaveBeenCalledWith('content', '/c/pub/عام', 'سعيد_1', { force: true });
	});
});

describe('moveCategoryTier trusts the stored category', () => {
	it('a stale Category whose stored tier already is the target is a no-op', async () => {
		c.getEntry.mockImplementation(async (rt: string, sp: string) =>
			rt === 'content' && sp === '/categories'
				? { payload: { body: { ...cat(), tier: 'mem' } } }
				: { shortname: 'x' }
		);
		await moveCategoryTier(cat({ tier: 'pub' }), 'mem');
		for (const f of [c.create, c.move, c.remove, c.patch]) expect(f).not.toHaveBeenCalled();
	});
});

describe('everything under a thread, at any depth', () => {
	type Rec = { subpath: string; shortname: string; resource_type: string };
	const rec = (subpath: string, shortname: string, resource_type = 'content'): Rec => ({
		subpath,
		shortname,
		resource_type
	});

	/** A tiny dmart: query sees what is stored; move and remove take records away. */
	function fakeStore(records: Rec[]) {
		let store = [...records];
		const key = (sp: string) => sp.replace(/^\/+/, '');
		c.query.mockImplementation(async (q: { subpath: string; exact_subpath?: boolean }) => {
			const sp = key(q.subpath);
			const hits = store.filter((r) =>
				q.exact_subpath ? r.subpath === sp : r.subpath === sp || r.subpath.startsWith(sp + '/')
			);
			return { records: hits, total: hits.length };
		});
		const drop = (sp: string, sn: string) => {
			store = store.filter((r) => !(r.subpath === key(sp) && r.shortname === sn));
		};
		c.move.mockImplementation(async (_rt: string, from: { subpath: string; shortname: string }) =>
			drop(from.subpath, from.shortname)
		);
		c.remove.mockImplementation(async (_rt: string, sp: string, sn: string) => drop(sp, sn));
	}

	it('deleteThreadTree deletes deepest first, then the thread', async () => {
		fakeStore([
			rec('c/pub/general/t1', 'r1'),
			rec('c/pub/general/t1/r1/x', 'y'),
			rec('c/pub/general/t1/r1', 'x')
		]);
		await deleteThreadTree({ tier: 'pub', category: 'general', thread: 't1' });
		expect(c.remove.mock.calls.map(([rt, sp, sn]) => `${rt} ${sp}/${sn}`)).toEqual([
			'content /c/pub/general/t1/r1/x/y',
			'content /c/pub/general/t1/r1/x',
			'content /c/pub/general/t1/r1',
			'content /c/pub/general/t1'
		]);
	});

	it('moveThreadTree moves every descendant, keeping its relative subpath', async () => {
		c.getEntry.mockImplementation(async (_rt: string, sp: string) =>
			sp === '/c/pub/general' ? { shortname: 't1' } : null
		);
		fakeStore([rec('c/pub/general/t1/r1/x', 'y'), rec('c/pub/general/t1', 'r1')]);
		const progress: [number, number][] = [];
		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: 't1' },
			{ tier: 'mem', category: 'lounge' },
			(d, n) => progress.push([d, n])
		);
		const moves = c.move.mock.calls.map(
			([rt, from, to]) => `${rt} ${from.subpath}/${from.shortname} -> ${to.subpath}/${to.shortname}`
		);
		expect(moves).toEqual([
			'content /c/pub/general/t1 -> /c/mem/lounge/t1',
			// shallowest first: a moved folder takes its subtree along
			'content /c/pub/general/t1/r1 -> /c/mem/lounge/t1/r1',
			'content /c/pub/general/t1/r1/x/y -> /c/mem/lounge/t1/r1/x/y'
		]);
		expect(progress.at(-1)).toEqual([3, 3]);
	});

	it('moveCategoryTier finds threads from records at any depth under the category', async () => {
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
			rt === 'folder' && sp === '/c/pub' && sn === 'general' ? { payload: { body: {} } } : null
		);
		// only a deep leftover remains: its thread is the 4th segment
		fakeStore([rec('c/pub/general/t9/r1/x', 'y')]);
		await moveCategoryTier(cat(), 'mem');
		expect(c.move).toHaveBeenCalledWith(
			'content',
			{ subpath: '/c/pub/general/t9/r1/x', shortname: 'y' },
			{ subpath: '/c/mem/general/t9/r1/x', shortname: 'y' },
			{ force: true }
		);
		expect(c.remove).toHaveBeenCalledWith('folder', '/c/pub', 'general');
		expect(c.patch).toHaveBeenCalledWith('content', '/categories', 'general', {
			payload: { content_type: 'json', schema_shortname: 'category', body: { tier: 'mem' } }
		});
	});
});

describe('moveCategoryTier: the target folder accepts every thread it will receive (review C-I1)', () => {
	const policy = (schemas: string[]) => ({
		content_resource_types: ['content'],
		content_schema_shortnames: schemas
	});
	type Rec = { subpath: string; shortname: string; resource_type: string; attributes?: object };

	/**
	 * A source folder /c/pub/help with `source` policy, an optional existing target folder
	 * /c/mem/help, and thread records directly in the source with the given schemas.
	 */
	function setup(opts: { source: object | null; target?: object; threads: [string, string][] }) {
		let store: Rec[] = opts.threads.map(([sn, schema]) => ({
			subpath: 'c/pub/help',
			shortname: sn,
			resource_type: 'content',
			attributes: { payload: { content_type: 'json', schema_shortname: schema } }
		}));
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
			if (rt === 'content' && sp === '/categories') return { payload: { body: { tier: 'pub' } } };
			if (rt === 'content') {
				const at = sp.replace(/^\/+/, '');
				return store.some((r) => r.subpath === at && r.shortname === sn) ? { shortname: sn } : null;
			}
			if (rt === 'folder' && sp === '/c/pub' && sn === 'help' && opts.source)
				return { payload: { body: opts.source } };
			if (rt === 'folder' && sp === '/c/mem' && sn === 'help' && opts.target)
				return { payload: { body: opts.target } };
			return null;
		});
		c.query.mockImplementation(async (q: { subpath: string; exact_subpath?: boolean }) => {
			const sp = q.subpath.replace(/^\/+/, '');
			const hits = store.filter((r) =>
				q.exact_subpath ? r.subpath === sp : r.subpath === sp || r.subpath.startsWith(sp + '/')
			);
			return { records: hits, total: hits.length };
		});
		c.move.mockImplementation(async (_rt: string, from: { subpath: string; shortname: string }) => {
			const at = from.subpath.replace(/^\/+/, '');
			store = store.filter((r) => !(r.subpath === at && r.shortname === from.shortname));
		});
	}
	const help = (post_types: string[]) => cat({ key: 'help', tier: 'pub', post_types });
	const createdBody = () => c.create.mock.calls.find(([rt]) => rt === 'folder')?.[3].payload.body;

	it('a new target gets the union of the source policy, the entry types and the threads present', async () => {
		// an older narrowed policy: `question` was unticked while question threads were left
		setup({
			source: policy(['thread_discussion']),
			threads: [
				['t1', 'thread_discussion'],
				['t2', 'thread_question']
			]
		});
		await moveCategoryTier(help(['discussion', 'announcement']), 'mem');
		expect(c.create.mock.calls[0].slice(0, 3)).toEqual(['folder', '/c/mem', 'help']);
		expect([...createdBody().content_schema_shortnames].sort()).toEqual([
			'thread_announcement',
			'thread_discussion',
			'thread_question'
		]);
		expect(createdBody().content_resource_types).toEqual(['content']);
		expect(c.move).toHaveBeenCalledTimes(2);
	});

	it('an existing target with a narrower policy is widened before any thread moves', async () => {
		setup({
			source: policy(['thread_discussion', 'thread_question']),
			target: policy(['thread_discussion']),
			threads: [['t2', 'thread_question']]
		});
		await moveCategoryTier(help(['discussion', 'question']), 'mem');
		expect(c.create).not.toHaveBeenCalled();
		const widened = c.update.mock.calls.find(([rt]) => rt === 'folder');
		expect(widened?.slice(0, 3)).toEqual(['folder', '/c/mem', 'help']);
		expect([...widened![3].payload.body.content_schema_shortnames].sort()).toEqual([
			'thread_discussion',
			'thread_question'
		]);
		expect(c.update.mock.invocationCallOrder[0]).toBeLessThan(c.move.mock.invocationCallOrder[0]);
	});

	it('an existing target that already accepts everything is left alone', async () => {
		setup({
			source: policy(['thread_discussion']),
			target: policy(['thread_discussion', 'thread_question']),
			threads: [['t1', 'thread_discussion']]
		});
		await moveCategoryTier(help(['discussion']), 'mem');
		expect(c.update).not.toHaveBeenCalled();
	});

	it('an unrestricted source policy makes an unrestricted target', async () => {
		setup({
			source: { content_resource_types: ['content'] },
			threads: [['t1', 'thread_question']]
		});
		await moveCategoryTier(help(['discussion']), 'mem');
		expect(createdBody()).toEqual({ content_resource_types: ['content'] });
	});
});

describe('staff tree writes force past a member-held lock (review A-C1)', () => {
	it('every move and delete is sent with force: true', async () => {
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
			if (rt === 'content' && sp === '/categories') return { payload: { body: { tier: 'pub' } } };
			if (rt === 'folder') return sp === '/c/pub' ? { payload: { body: {} } } : null;
			return sp === '/c/pub/general' && sn === 't1' ? { shortname: 't1' } : null;
		});
		let left = [{ subpath: 'c/pub/general/t1', shortname: 'r1', resource_type: 'content' }];
		c.query.mockImplementation(async (q: { subpath: string }) => {
			const sp = q.subpath.replace(/^\/+/, '');
			const hits = left.filter((r) => r.subpath === sp || r.subpath.startsWith(sp + '/'));
			return { records: hits, total: hits.length };
		});
		const drop = (sp: string, sn: string) => {
			left = left.filter((r) => !(r.subpath === sp.replace(/^\/+/, '') && r.shortname === sn));
		};
		c.move.mockImplementation(async (_rt: string, from: { subpath: string; shortname: string }) =>
			drop(from.subpath, from.shortname)
		);
		c.remove.mockImplementation(async (_rt: string, sp: string, sn: string) => drop(sp, sn));
		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: 't1' },
			{ tier: 'mem', category: 'lounge' }
		);
		for (const call of c.move.mock.calls) expect(call[3]).toEqual({ force: true });
		expect(c.move).toHaveBeenCalledTimes(2);

		left = [{ subpath: 'c/pub/general/t1', shortname: 'r1', resource_type: 'content' }];
		await deleteThreadTree({ tier: 'pub', category: 'general', thread: 't1' });
		expect(c.remove.mock.calls.length).toBeGreaterThan(0);
		for (const call of c.remove.mock.calls) expect(call[3]).toEqual({ force: true });
	});
});
