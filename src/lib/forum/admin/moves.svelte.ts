// Thread moves that outlive the menu that started them (Review Focus 4: a move that stops
// halfway is resumed by running it again).
//
// A move runs here, not inside a component. On the thread page the live event for the moved
// entry refetches the thread, the page shows "not found" and the ModMenu unmounts mid-move;
// progress and errors therefore go to toasts (the root layout's Toaster outlives every page).
// What is left to do is kept per thread shortname, with the thread as it was when the move
// BEGAN, in sessionStorage too: any ModMenu for that thread, the moderation queue, or the
// same tab after a reload offers "Resume", and resuming always starts from that original
// location, where moveThreadTree finds the replies still waiting.
//
// A resume re-reads both categories first (review C-I6): an admin may have moved either one
// to another access tier since, which carried the thread (or the replies left behind) to the
// new tier folder. The resume then takes the leftovers from where the source category is
// now, into the target category's current tier folder; a target that became readable by
// more people is only used after the moderator confirms (`allowWider`).
// While a move runs, leaving the page asks first (review C-M8).
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { toast } from 'svelte-sonner';
import { fetchCategories } from '$lib/forum/settings';
import { categoryPath } from '$lib/model/paths';
import { TIERS, tierLabelKey } from '$lib/model/tiers';
import type { Category, Thread, TierKey } from '$lib/model/types';
import { moveThread, movedThread } from './moderation';
import { holdUnload, releaseUnload } from './unloadGuard';

export interface MoveError {
	/**
	 * DmartError.type (`not_found`, `post_type`, `same_category`, …), `target_gone`,
	 * `target_wider` (the target became more public: resume with allowWider), or `error`.
	 */
	type: string;
	message: string;
	/** For `target_wider`: the target's current tier. */
	values?: { tier: TierKey };
}

export interface PendingMove {
	/** The thread's shortname (the same at the source and at the target). */
	key: string;
	/** The thread where the move began: a resume always starts from here. */
	from: Thread;
	to: Category;
	running: boolean;
	done: number;
	total: number;
	/** The last failure; null while running, or when a reload cut the move off. */
	error: MoveError | null;
}

const STORAGE_KEY = 'montada.pendingMoves';

type Stored = { from: Thread; to: Category; error: MoveError | null };

function revive(t: Thread): Thread {
	return { ...t, createdAt: new Date(t.createdAt), updatedAt: new Date(t.updatedAt) };
}

function restore(): Record<string, PendingMove> {
	try {
		const raw = sessionStorage.getItem(STORAGE_KEY);
		const data = raw ? (JSON.parse(raw) as Record<string, Stored>) : null;
		const out: Record<string, PendingMove> = {};
		for (const [key, v] of Object.entries(data ?? {})) {
			if (!v?.from?.ref?.subpath || !v.from.shortname || !v?.to?.key || !v.to.tier) continue;
			const error =
				v.error && typeof v.error.message === 'string' && typeof v.error.type === 'string'
					? v.error
					: null;
			out[key] = { key, from: revive(v.from), to: v.to, running: false, done: 0, total: 0, error };
		}
		return out;
	} catch {
		return {}; // no storage, or unreadable: nothing to resume
	}
}

let moves = $state.raw<Record<string, PendingMove>>(restore());

function persist(): void {
	try {
		const list = Object.values(moves);
		if (list.length === 0) sessionStorage.removeItem(STORAGE_KEY);
		else
			sessionStorage.setItem(
				STORAGE_KEY,
				JSON.stringify(
					Object.fromEntries(list.map((m) => [m.key, { from: m.from, to: m.to, error: m.error }]))
				)
			);
	} catch {
		// storage unavailable: the pending move lasts for this page only
	}
}

function put(m: PendingMove): void {
	moves = { ...moves, [m.key]: m };
}

function drop(key: string): void {
	if (!(key in moves)) return;
	const next = { ...moves };
	delete next[key];
	moves = next;
}

const t = (key: string, values?: Record<string, string | number>) =>
	get(_)(key, values ? { values } : undefined);
const toastId = (key: string) => `montada-move:${key}`;

/** The translated reason a move failed (our own error types), else dmart's message. */
export function moveErrorText(e: MoveError): string {
	switch (e.type) {
		case 'not_found':
			return t('moderation.err_not_found');
		case 'post_type':
			return t('moderation.err_post_type');
		case 'same_category':
			return t('moderation.err_same_category');
		case 'target_gone':
			return t('moderation.err_target_gone');
		case 'target_wider':
			return t('moderation.err_target_wider', {
				access: t(tierLabelKey(e.values?.tier ?? 'pub'))
			});
		default:
			return e.message;
	}
}

const READ_RANK = { public: 0, members: 1, staff: 2, roles: 3 } as const;

/**
 * Whether people who can't read a category at tier `was` may read one at tier `now`: a wider
 * tier, or private to private (each private category is read through its own roles, so the
 * move dialog warns on any move out of a private category, the custom roles spec's "private to
 * anything"). For a move between two categories, not for one category's tier over time.
 */
export function morePublic(now: TierKey, was: TierKey): boolean {
	if (now === 'priv' && was === 'priv') return true;
	return READ_RANK[TIERS[now].read] < READ_RANK[TIERS[was].read];
}

class MoveRefused extends Error {
	readonly type: string;
	readonly values?: { tier: TierKey };
	constructor(type: string, message: string, values?: { tier: TierKey }) {
		super(message);
		this.type = type;
		this.values = values;
	}
}

/**
 * Both ends of a pending move as they are stored now: the source thread at its category's
 * current tier, and the target category as it is now (refused when it is gone).
 */
async function liveEnds(m: PendingMove): Promise<{ from: Thread; to: Category }> {
	const cats = await fetchCategories();
	const to = cats.find((c) => c.key === m.to.key);
	if (!to) throw new MoveRefused('target_gone', `category ${m.to.key} no longer exists`);
	const tier = cats.find((c) => c.key === m.from.category)?.tier ?? m.from.tier;
	const from: Thread =
		tier === m.from.tier
			? m.from
			: {
					...m.from,
					tier,
					ref: { subpath: categoryPath(tier, m.from.category), shortname: m.from.ref.shortname }
				};
	return { from, to };
}

function showProgress(m: PendingMove): void {
	const title = m.from.body.title;
	toast.loading(
		m.total > 0
			? t('moderation.move_progress_toast', { title, done: m.done, total: m.total })
			: t('moderation.move_starting_toast', { title }),
		{ id: toastId(m.key), duration: Number.POSITIVE_INFINITY }
	);
}

/** The unfinished move of this thread (by shortname), if any. */
export function pendingMoveFor(key: string): PendingMove | null {
	return moves[key] ?? null;
}

/** Every unfinished move in this tab. */
export function pendingMoves(): PendingMove[] {
	return Object.values(moves);
}

export interface MoveOptions {
	/** The moderator confirmed a resume into a target that became more public. */
	allowWider?: boolean;
	/**
	 * No toasts (bulk moderation shows its own progress and failure, over which a toast would
	 * lie); a failed move still waits for Resume in the thread's menu.
	 */
	quiet?: boolean;
}

/**
 * Moves `from` to `to`, or, when this thread already has an unfinished move, resumes THAT one
 * (its original source and target, whatever is passed), re-reading where both categories are
 * now (liveEnds). Resolves with the moved thread, or null when it failed or needs a confirm
 * (kept for Resume and shown in a toast) or is running.
 */
export async function startMove(
	from: Thread,
	to: Category,
	opts: MoveOptions = {}
): Promise<Thread | null> {
	const key = from.shortname;
	const prev = moves[key];
	if (prev?.running) return null;
	let cur: PendingMove = {
		key,
		from: prev?.from ?? from,
		to: prev?.to ?? to,
		running: true,
		done: 0,
		total: 0,
		error: null
	};
	put(cur);
	persist();
	if (!opts.quiet) showProgress(cur);
	const guard = `move:${key}`;
	holdUnload(guard);
	try {
		if (prev) {
			const live = await liveEnds(cur);
			// the same target, opened up since the move began (its tier changed to a wider one)
			if (live.to.tier !== cur.to.tier && morePublic(live.to.tier, cur.to.tier) && !opts.allowWider)
				throw new MoveRefused(
					'target_wider',
					`${live.to.key} is now readable more widely (${live.to.tier})`,
					{ tier: live.to.tier }
				);
			cur = { ...cur, from: live.from, to: live.to };
			put(cur);
			persist();
		}
		await moveThread(cur.from, cur.to, (done, total) => {
			cur = { ...cur, done, total };
			put(cur);
			if (!opts.quiet) showProgress(cur);
		});
	} catch (e) {
		const type = (e as { type?: unknown })?.type;
		const values = e instanceof MoveRefused ? e.values : undefined;
		const error: MoveError = {
			type: typeof type === 'string' ? type : 'error',
			message: e instanceof Error ? e.message : String(e),
			...(values ? { values } : {})
		};
		cur = { ...cur, running: false, error };
		put(cur);
		persist();
		const wider = error.type === 'target_wider';
		if (!opts.quiet)
			toast.error(t('moderation.move_failed_toast', { title: cur.from.body.title }), {
				id: toastId(key),
				duration: Number.POSITIVE_INFINITY,
				description: moveErrorText(error),
				action: {
					label: t(wider ? 'moderation.move_resume_anyway' : 'moderation.move_resume'),
					onClick: () => void resumeMove(key, { allowWider: wider })
				}
			});
		return null;
	} finally {
		releaseUnload(guard);
	}
	drop(key);
	persist();
	if (opts.quiet) toast.dismiss(toastId(key));
	else toast.success(t('moderation.move_done'), { id: toastId(key), duration: 4000 });
	return movedThread(cur.from, cur.to);
}

/**
 * Resumes the unfinished move of this thread: from where its source category is now, into
 * its target category's current tier (see startMove).
 */
export function resumeMove(key: string, opts: MoveOptions = {}): Promise<Thread | null> {
	const m = moves[key];
	return m ? startMove(m.from, m.to, opts) : Promise.resolve(null);
}

/** Whether resuming this move needs the moderator to confirm a more public target first. */
export function needsWiderConfirm(m: PendingMove): boolean {
	return m.error?.type === 'target_wider';
}

/** Forgets an unfinished move (for instance after finishing it by hand). */
export function dismissMove(key: string): void {
	if (moves[key]?.running) return;
	drop(key);
	persist();
	toast.dismiss(toastId(key));
}
