import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	moveThread: vi.fn(),
	fetchCategories: vi.fn(),
	toast: { loading: vi.fn(), success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }
}));

vi.mock('$lib/forum/settings', () => ({ fetchCategories: h.fetchCategories }));

vi.mock('./moderation', () => ({
	moveThread: h.moveThread,
	movedThread: (t: Thread, to: Category): Thread => ({
		...t,
		ref: { subpath: `/c/${to.tier}/${to.key}`, shortname: t.shortname },
		tier: to.tier,
		category: to.key
	})
}));
vi.mock('svelte-sonner', () => ({ toast: h.toast }));
vi.mock('svelte-i18n', async () => {
	const { readable } = await import('svelte/store');
	return { _: readable((k: string) => k) };
});

type Moves = typeof import('./moves.svelte');

/** A fresh copy of the module, as after a reload or in a newly mounted component tree. */
async function load(): Promise<Moves> {
	vi.resetModules();
	return import('./moves.svelte');
}

const thread = (over: Partial<Thread> = {}): Thread => ({
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'alice',
	createdAt: new Date(2026, 10, 1, 9, 30),
	updatedAt: new Date(2026, 10, 2, 10, 0),
	body: {
		title: 'Hello',
		body: 'Hi',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	},
	...over
});

const category = (key: string, tier: Category['tier'] = 'pub'): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: [],
	tier
});

/** The same thread as a refetch shows it once its entry already sits in the target. */
const atTarget = () =>
	thread({ ref: { subpath: '/c/staff/team', shortname: 't1' }, tier: 'staff', category: 'team' });

beforeEach(() => {
	vi.clearAllMocks();
	sessionStorage.clear();
	// the categories as they are stored now: unchanged since the moves began
	h.fetchCategories.mockResolvedValue([category('general'), category('team', 'staff')]);
});

describe('morePublic', () => {
	it('private to anything (another private category too: other roles may read it), and staff to a shared tier; never the reverse', async () => {
		const { morePublic } = await load();
		expect(morePublic('pub', 'priv')).toBe(true);
		expect(morePublic('staff', 'priv')).toBe(true);
		expect(morePublic('priv', 'priv')).toBe(true);
		expect(morePublic('mem', 'staff')).toBe(true);
		expect(morePublic('pub', 'staff')).toBe(true);
		expect(morePublic('priv', 'pub')).toBe(false);
		expect(morePublic('priv', 'staff')).toBe(false);
		expect(morePublic('staff', 'mem')).toBe(false);
		expect(morePublic('staff', 'staff')).toBe(false);
		expect(morePublic('pub', 'pub')).toBe(false);
	});
});

describe('pending moves', () => {
	it('a failed move, then a remount, still offers Resume from the original location', async () => {
		const m = await load();
		h.moveThread.mockImplementationOnce(async (_t, _to, onProgress) => {
			onProgress?.(1, 4); // the thread entry moved, then the replies stopped
			throw new Error('timeout');
		});
		expect(await m.startMove(thread(), category('team', 'staff'))).toBeNull();

		const failed = m.pendingMoveFor('t1');
		expect(failed).toMatchObject({ running: false, done: 1, total: 4, to: { key: 'team' } });
		expect(failed?.error?.message).toBe('timeout');
		expect(failed?.from.ref.subpath).toBe('/c/pub/general');
		// the moderator sees the failure even if the menu that started it is gone
		expect(h.toast.error).toHaveBeenCalledWith(
			'moderation.move_failed_toast',
			expect.objectContaining({
				action: expect.objectContaining({ label: 'moderation.move_resume' })
			})
		);

		// remount (a new module instance reads sessionStorage), on the thread's new page
		const again = await load();
		const offer = again.pendingMoveFor(atTarget().shortname);
		expect(offer?.from.ref).toEqual({ subpath: '/c/pub/general', shortname: 't1' });
		expect(offer?.from.createdAt).toBeInstanceOf(Date);
		expect(offer?.from.createdAt.getTime()).toBe(thread().createdAt.getTime());
		expect(offer?.to.key).toBe('team');

		h.moveThread.mockResolvedValueOnce(undefined);
		const moved = await again.resumeMove('t1');
		expect(h.moveThread).toHaveBeenLastCalledWith(
			expect.objectContaining({
				category: 'general',
				ref: { subpath: '/c/pub/general', shortname: 't1' }
			}),
			expect.objectContaining({ key: 'team', tier: 'staff' }),
			expect.any(Function)
		);
		expect(moved?.ref).toEqual({ subpath: '/c/staff/team', shortname: 't1' });
		expect(again.pendingMoveFor('t1')).toBeNull();
		expect(again.pendingMoves()).toEqual([]);
		expect((await load()).pendingMoveFor('t1')).toBeNull(); // nothing left in storage either
	});

	it('starting again while a move is pending resumes it: same source, same target', async () => {
		const m = await load();
		h.moveThread.mockRejectedValueOnce(new Error('offline'));
		await m.startMove(thread(), category('team', 'staff'));
		h.moveThread.mockResolvedValueOnce(undefined);
		await m.startMove(atTarget(), category('qa'));
		const [from, to] = h.moveThread.mock.calls[1];
		expect(from.ref.subpath).toBe('/c/pub/general');
		expect(to.key).toBe('team');
	});

	it('a move in flight is not started twice', async () => {
		const m = await load();
		let finish!: () => void;
		h.moveThread.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
		const first = m.startMove(thread(), category('team', 'staff'));
		expect(m.pendingMoveFor('t1')?.running).toBe(true);
		expect(await m.startMove(thread(), category('team', 'staff'))).toBeNull();
		finish();
		expect((await first)?.category).toBe('team');
		expect(h.moveThread).toHaveBeenCalledTimes(1);
	});

	it('a move cut off by a reload comes back as interrupted, ready to resume', async () => {
		const m = await load();
		h.moveThread.mockImplementationOnce(() => new Promise<void>(() => {}));
		void m.startMove(thread(), category('team', 'staff'));
		const after = await load();
		expect(after.pendingMoveFor('t1')).toMatchObject({ running: false, error: null });
		expect(after.pendingMoves()).toHaveLength(1);
	});

	it('dismiss forgets a pending move', async () => {
		const m = await load();
		h.moveThread.mockRejectedValueOnce(new Error('x'));
		await m.startMove(thread(), category('team', 'staff'));
		m.dismissMove('t1');
		expect(m.pendingMoveFor('t1')).toBeNull();
		expect((await load()).pendingMoves()).toEqual([]);
	});

	it('unreadable storage starts empty instead of failing', async () => {
		sessionStorage.setItem('montada.pendingMoves', '{not json');
		const m = await load();
		expect(m.pendingMoves()).toEqual([]);
	});

	it('a quiet move (bulk moderation) shows no toast, its failure kept for Resume', async () => {
		const m = await load();
		h.moveThread.mockImplementationOnce(async (_t, _to, onProgress) => onProgress?.(1, 2));
		expect(await m.startMove(thread(), category('team', 'staff'), { quiet: true })).not.toBeNull();
		expect(h.toast.loading).not.toHaveBeenCalled();
		expect(h.toast.success).not.toHaveBeenCalled();
		h.moveThread.mockRejectedValueOnce(new Error('down'));
		const other = thread({ shortname: 't2', ref: { subpath: '/c/pub/general', shortname: 't2' } });
		expect(await m.startMove(other, category('team', 'staff'), { quiet: true })).toBeNull();
		expect(h.toast.loading).not.toHaveBeenCalled();
		expect(h.toast.error).not.toHaveBeenCalled();
		expect(m.pendingMoveFor('t2')?.error?.message).toBe('down');
	});
});

describe('resuming re-reads where the categories are now (review C-I6)', () => {
	/** A move of t1 (general, pub) to team (staff) that failed after the thread entry moved. */
	async function failedMove(): Promise<Moves> {
		const m = await load();
		h.moveThread.mockRejectedValueOnce(new Error('timeout'));
		await m.startMove(thread(), category('team', 'staff'));
		h.moveThread.mockClear();
		return m;
	}

	it('the target moved to another tier: the rest goes to its current tier folder', async () => {
		const m = await failedMove();
		h.fetchCategories.mockResolvedValue([category('general'), category('team', 'memstaff')]);
		h.moveThread.mockResolvedValueOnce(undefined);
		// members-only is more public than staff-only: a plain resume asks first
		expect(await m.resumeMove('t1')).toBeNull();
		expect(h.moveThread).not.toHaveBeenCalled();
		expect(m.pendingMoveFor('t1')?.error).toMatchObject({
			type: 'target_wider',
			values: { tier: 'memstaff' }
		});
		expect(h.toast.error).toHaveBeenLastCalledWith(
			'moderation.move_failed_toast',
			expect.objectContaining({
				description: 'moderation.err_target_wider',
				action: expect.objectContaining({ label: 'moderation.move_resume_anyway' })
			})
		);

		const moved = await m.resumeMove('t1', { allowWider: true });
		expect(h.moveThread).toHaveBeenCalledTimes(1);
		const [from, to] = h.moveThread.mock.calls[0];
		expect(from.ref).toEqual({ subpath: '/c/pub/general', shortname: 't1' });
		expect(to).toMatchObject({ key: 'team', tier: 'memstaff' });
		expect(moved?.ref).toEqual({ subpath: '/c/memstaff/team', shortname: 't1' });
	});

	it('a target that became more private needs no confirm', async () => {
		const m = await load();
		h.moveThread.mockRejectedValueOnce(new Error('timeout'));
		await m.startMove(thread(), category('lounge', 'mem'));
		h.fetchCategories.mockResolvedValue([category('general'), category('lounge', 'staff')]);
		h.moveThread.mockResolvedValueOnce(undefined);
		expect(await m.resumeMove('t1')).not.toBeNull();
		expect(h.moveThread).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ key: 'lounge', tier: 'staff' }),
			expect.any(Function)
		);
	});

	it('a private target still private on resume needs no confirm', async () => {
		const m = await load();
		h.moveThread.mockRejectedValueOnce(new Error('timeout'));
		await m.startMove(thread(), category('vault', 'priv'));
		h.fetchCategories.mockResolvedValue([category('general'), category('vault', 'priv')]);
		h.moveThread.mockResolvedValueOnce(undefined);
		expect(await m.resumeMove('t1')).not.toBeNull();
		expect(m.pendingMoveFor('t1')).toBeNull();
	});

	it('the source moved to another tier: the replies left behind are taken from there', async () => {
		const m = await failedMove();
		h.fetchCategories.mockResolvedValue([category('general', 'mem'), category('team', 'staff')]);
		h.moveThread.mockResolvedValueOnce(undefined);
		await m.resumeMove('t1');
		const [from] = h.moveThread.mock.calls[0];
		expect(from).toMatchObject({
			tier: 'mem',
			category: 'general',
			ref: { subpath: '/c/mem/general', shortname: 't1' }
		});
	});

	it('the target category is gone: the move is refused, nothing moves', async () => {
		const m = await failedMove();
		h.fetchCategories.mockResolvedValue([category('general')]);
		expect(await m.resumeMove('t1')).toBeNull();
		expect(h.moveThread).not.toHaveBeenCalled();
		expect(m.pendingMoveFor('t1')?.error?.type).toBe('target_gone');
	});
});

describe('leaving the page while a move runs (review C-M8)', () => {
	// Spies, not a dispatched event: earlier tests leave moves that never end (a "reload"),
	// whose module instances still hold their own guard on this window.
	afterEach(() => vi.restoreAllMocks());

	/** The beforeunload handler this module instance adds, and whether it was removed. */
	function watch() {
		const add = vi.spyOn(window, 'addEventListener');
		const rm = vi.spyOn(window, 'removeEventListener');
		const handler = () =>
			add.mock.calls.find(([type]) => type === 'beforeunload')?.[1] as
				((e: Event) => void) | undefined;
		const removed = () =>
			rm.mock.calls.some(([type, fn]) => type === 'beforeunload' && fn === handler());
		return { handler, removed };
	}

	it('asks before unloading while a move runs, and not once it ends', async () => {
		const m = await load();
		const w = watch();
		let finish!: () => void;
		h.moveThread.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
		const running = m.startMove(thread(), category('team', 'staff'));
		const ask = w.handler();
		expect(ask).toBeTypeOf('function');
		const e = new Event('beforeunload', { cancelable: true });
		ask!(e);
		expect(e.defaultPrevented).toBe(true);
		expect(w.removed()).toBe(false);
		finish();
		await running;
		expect(w.removed()).toBe(true);
	});

	it('a failed move releases the prompt too', async () => {
		const m = await load();
		const w = watch();
		h.moveThread.mockRejectedValueOnce(new Error('x'));
		await m.startMove(thread(), category('team', 'staff'));
		expect(w.handler()).toBeTypeOf('function');
		expect(w.removed()).toBe(true);
	});
});
