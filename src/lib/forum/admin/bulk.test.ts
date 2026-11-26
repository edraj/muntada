import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Reply, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	setLocked: vi.fn(),
	setPinned: vi.fn(),
	hardDelete: vi.fn(),
	startMove: vi.fn(),
	pendingMoveFor: vi.fn()
}));

vi.mock('./moderation', () => ({
	setLocked: h.setLocked,
	setPinned: h.setPinned,
	hardDelete: h.hardDelete,
	allowsPostType: (c: Category, p: string) => c.post_types.length === 0 || c.post_types.includes(p)
}));
vi.mock('./moves.svelte', () => ({
	startMove: h.startMove,
	pendingMoveFor: h.pendingMoveFor,
	moveErrorText: (e: { message: string }) => `text: ${e.message}`
}));

import {
	BulkMoveError,
	changes,
	deleteOrder,
	moveTargets,
	replyStep,
	runInOrder,
	threadStep
} from './bulk';

const thread = (shortname: string, over: Partial<Thread['body']> = {}, postType = 'discussion') =>
	({
		shortname,
		ref: { subpath: '/c/pub/general', shortname },
		tier: 'pub',
		category: 'general',
		postType,
		owner: 'alice',
		body: { title: shortname, pinned: false, locked: false, ...over }
	}) as unknown as Thread;

const category = (key: string, post_types: string[] = [], tier: Category['tier'] = 'pub') =>
	({ key, tier, post_types, name: { en: key } }) as unknown as Category;

beforeEach(() => {
	for (const f of Object.values(h)) f.mockReset();
	h.pendingMoveFor.mockReturnValue(null);
});

describe('runInOrder', () => {
	it('runs every item in order and counts the skipped apart', async () => {
		const seen: string[] = [];
		const steps: [number, number][] = [];
		const r = await runInOrder(
			['a', 'b', 'c'],
			async (x) => {
				seen.push(x);
				return x === 'b' ? 'skipped' : 'done';
			},
			{ onStep: (d, n) => steps.push([d, n]) }
		);
		expect(seen).toEqual(['a', 'b', 'c']);
		expect(r).toEqual({ done: ['a', 'c'], skipped: ['b'], failed: null, left: [], stopped: false });
		expect(steps).toEqual([
			[1, 3],
			[2, 3],
			[3, 3]
		]);
	});

	it('stops at the first failure: what was done stays done, the rest is left', async () => {
		const boom = new Error('refused');
		const work = vi.fn(async (x: string) => {
			if (x === 'b') throw boom;
			return 'done' as const;
		});
		const r = await runInOrder(['a', 'b', 'c', 'd'], work);
		expect(work).toHaveBeenCalledTimes(2);
		expect(r.done).toEqual(['a']);
		expect(r.failed).toEqual({ item: 'b', error: boom });
		expect(r.left).toEqual(['c', 'd']);
		expect(r.stopped).toBe(false);
	});

	it('stops before the next item when asked (the page was left)', async () => {
		let stop = false;
		const r = await runInOrder(
			['a', 'b', 'c'],
			async () => {
				stop = true;
				return 'done';
			},
			{ stop: () => stop }
		);
		expect(r.done).toEqual(['a']);
		expect(r.left).toEqual(['b', 'c']);
		expect(r.stopped).toBe(true);
	});
});

describe('threadStep', () => {
	it('skips a thread already as asked, without writing', async () => {
		expect(changes('lock', thread('t', { locked: true }))).toBe(false);
		expect(changes('unpin', thread('t'))).toBe(false);
		expect(changes('delete', thread('t'))).toBe(true);
		expect(await threadStep('lock', thread('t', { locked: true }))).toBe('skipped');
		expect(await threadStep('unpin', thread('t'))).toBe('skipped');
		expect(h.setLocked).not.toHaveBeenCalled();
		expect(h.setPinned).not.toHaveBeenCalled();
	});

	it('goes through the single actions', async () => {
		const t = thread('t', { pinned: true, locked: true });
		expect(await threadStep('unlock', t)).toBe('done');
		expect(h.setLocked).toHaveBeenCalledWith(t, false);
		expect(await threadStep('unpin', t)).toBe('done');
		expect(h.setPinned).toHaveBeenCalledWith(t, false);
		const u = thread('u');
		await threadStep('lock', u);
		await threadStep('pin', u);
		expect(h.setLocked).toHaveBeenLastCalledWith(u, true);
		expect(h.setPinned).toHaveBeenLastCalledWith(u, true);
		await threadStep('delete', u);
		expect(h.hardDelete).toHaveBeenCalledWith(u);
	});

	it('moves through the moves store, quietly', async () => {
		const t = thread('t');
		const to = category('news');
		h.startMove.mockResolvedValue({ ...t, category: 'news' });
		expect(await threadStep('move', t, to)).toBe('done');
		expect(h.startMove).toHaveBeenCalledWith(t, to, { quiet: true });
	});

	it('refuses a thread with an unfinished move of its own, before writing', async () => {
		h.pendingMoveFor.mockReturnValue({ to: { key: 'old' }, error: null });
		const e = await threadStep('move', thread('t'), category('news')).catch((x) => x);
		expect(e).toBeInstanceOf(BulkMoveError);
		expect(e.type).toBe('pending');
		expect(e.message).toBe('old');
		expect(h.startMove).not.toHaveBeenCalled();
	});

	it('fails when the move stops partway (its Resume stays with the thread)', async () => {
		h.startMove.mockImplementation(async () => {
			h.pendingMoveFor.mockReturnValue({ to: { key: 'news' }, error: { message: 'down' } });
			return null;
		});
		const e = await threadStep('move', thread('t'), category('news')).catch((x) => x);
		expect(e).toBeInstanceOf(BulkMoveError);
		expect(e.type).toBe('failed');
		expect(e.message).toBe('text: down');
	});

	it('a failing action fails the step', async () => {
		h.setLocked.mockRejectedValue(new Error('403'));
		await expect(threadStep('lock', thread('t'))).rejects.toThrow('403');
	});
});

describe('replies', () => {
	it('replyStep is the menu delete', async () => {
		const r = { shortname: 'r1' } as Reply;
		expect(await replyStep(r)).toBe('done');
		expect(h.hardDelete).toHaveBeenCalledWith(r);
	});

	it('deleteOrder goes from the last shown to the first, then the rest', () => {
		expect(deleteOrder(['r1', 's1', 's2', 'r2', 'r1'], ['r1', 'x', 's2', 'r2'])).toEqual([
			'r2',
			's2',
			'r1',
			'x'
		]);
	});
});

describe('moveTargets', () => {
	it('lists the other moderated categories, ok when they take every selected type', () => {
		const cats = [
			category('general'),
			category('qa', ['question']),
			category('any'),
			category('secret', [], 'priv')
		];
		const picked = [thread('a'), thread('b', {}, 'question')];
		const r = moveTargets(picked, 'general', cats, (c) => c.tier !== 'priv');
		expect(r.map((x) => [x.category.key, x.ok])).toEqual([
			['qa', false],
			['any', true]
		]);
	});
});
