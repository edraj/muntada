// Bulk moderation (round 3): one of the moderation menu's actions over the selected threads of a
// category, or Delete over the selected replies of a thread. Each item goes through the very same
// single action (setLocked, setPinned, hardDelete, startMove): the same grants, the same log entry
// and the same notice to its author. Items run one after another; the first failure stops the
// run, and what was done stays done. Loaded only once a moderator selects (bulkParts).
import { allowsPostType, hardDelete, setLocked, setPinned } from './moderation';
import { moveErrorText, pendingMoveFor, startMove } from './moves.svelte';
import type { CategoryRef } from '$lib/model/access';
import type { Category, Reply, Thread } from '$lib/model/types';

export type ThreadAction = 'lock' | 'unlock' | 'pin' | 'unpin' | 'move' | 'delete';

/** What one item came to: done, or skipped (it already was as asked). */
export type Step = 'done' | 'skipped';

export interface RunReport<T> {
	done: T[];
	/** Items that already were as the action asks (Lock on a locked thread): left alone. */
	skipped: T[];
	/** The item that failed, and why; null when none did. */
	failed: { item: T; error: unknown } | null;
	/** Items not tried: after the failure, or after the run was stopped. */
	left: T[];
	/** The run was stopped (its page was left) before the end. */
	stopped: boolean;
}

export interface RunOptions {
	/** After each item: how many are finished, of how many. */
	onStep?: (finished: number, total: number) => void;
	/** Asked before each item: true stops the run there. */
	stop?: () => boolean;
}

/** Runs `work` over `items` one after another, stopping at the first failure (RunReport). */
export async function runInOrder<T>(
	items: readonly T[],
	work: (item: T) => Promise<Step>,
	opts: RunOptions = {}
): Promise<RunReport<T>> {
	const report: RunReport<T> = { done: [], skipped: [], failed: null, left: [], stopped: false };
	for (let i = 0; i < items.length; i++) {
		if (opts.stop?.()) {
			report.stopped = true;
			report.left = items.slice(i);
			break;
		}
		const item = items[i];
		try {
			const step = await work(item);
			(step === 'skipped' ? report.skipped : report.done).push(item);
		} catch (error) {
			report.failed = { item, error };
			report.left = items.slice(i + 1);
			break;
		}
		opts.onStep?.(i + 1, items.length);
	}
	return report;
}

/** Whether `action` would change `t` (Lock on a locked thread wouldn't; Move and Delete always do). */
export function changes(action: ThreadAction, t: Thread): boolean {
	switch (action) {
		case 'lock':
			return !t.body.locked;
		case 'unlock':
			return !!t.body.locked;
		case 'pin':
			return !t.body.pinned;
		case 'unpin':
			return !!t.body.pinned;
		default:
			return true;
	}
}

/** Why a bulk move refused a thread (MoveRefusedError.type). */
export type MoveRefusal = 'pending' | 'failed';

/** A thread the bulk move could not take: an unfinished move of its own, or a failed move. */
export class BulkMoveError extends Error {
	readonly type: MoveRefusal;
	constructor(type: MoveRefusal, message: string) {
		super(message);
		this.type = type;
	}
}

/**
 * The single action of `action` for one thread; Move needs `to`. A thread already as the action
 * asks is skipped (no second notice to its author, no second log entry). Move goes through the
 * moves store (startMove), so a thread whose move stops partway keeps its Resume, as from its
 * menu; a thread that already has an unfinished move is refused (resuming would send it to that
 * move's own target, not `to`).
 */
export async function threadStep(action: ThreadAction, t: Thread, to?: Category): Promise<Step> {
	if (!changes(action, t)) return 'skipped';
	switch (action) {
		case 'lock':
		case 'unlock':
			await setLocked(t, action === 'lock');
			return 'done';
		case 'pin':
		case 'unpin':
			await setPinned(t, action === 'pin');
			return 'done';
		case 'delete':
			await hardDelete(t);
			return 'done';
		case 'move': {
			if (!to) throw new Error('move needs a target category');
			const pending = pendingMoveFor(t.shortname);
			if (pending) throw new BulkMoveError('pending', pending.to.key);
			const moved = await startMove(t, to, { quiet: true });
			if (!moved) {
				const e = pendingMoveFor(t.shortname)?.error;
				throw new BulkMoveError('failed', e ? moveErrorText(e) : '');
			}
			return 'done';
		}
	}
}

/** Delete for one reply: the moderation menu's (its side replies go back to the thread first). */
export async function replyStep(r: Reply): Promise<Step> {
	await hardDelete(r);
	return 'done';
}

/**
 * The bulk move's targets: every other category the person moderates, each `ok` when it takes
 * every selected thread's post type (a selection may mix types).
 */
export function moveTargets(
	threads: readonly Thread[],
	from: string,
	categories: readonly Category[],
	canModerate: (c: CategoryRef) => boolean
): { category: Category; ok: boolean }[] {
	const types = [...new Set(threads.map((t) => t.postType))];
	return categories
		.filter((c) => c.key !== from && canModerate(c))
		.map((category) => ({ category, ok: types.every((p) => allowsPostType(category, p)) }));
}

/**
 * The order replies are deleted in: the selection as the page shows it (`order`), last first, so
 * a side reply goes before the reply it answers (no release writes for replies that go too).
 */
export function deleteOrder(order: readonly string[], picked: readonly string[]): string[] {
	const want = new Set(picked);
	const shown = [...new Set(order)].filter((k) => want.has(k));
	const rest = picked.filter((k) => !shown.includes(k));
	return [...shown.reverse(), ...rest];
}
