/*
 * Slow mode (round 3, feature 12): a category's `slow_mode_seconds` (set on its admin page), or a
 * thread's own (staff set it from the thread's moderation menu; it wins), lets each member who is
 * not staff post once per that interval there: the category's new threads and replies, or the
 * thread's replies. The montada_guard dmart plugin enforces it (plugins/montada/lib/guard.mjs)
 * and refuses with `montada:slow:<seconds left>`.
 */
import type { MontadaStatus } from '$lib/dmart/client';

/** The intervals offered, in seconds (0: off); guard.mjs SLOW_MODE_SECONDS holds the same. */
export const SLOW_MODE_OPTIONS = [0, 10, 30, 60, 300, 900, 3600] as const;
/** The montada_guard version that enforces slow mode (its install's montada.json `version`). */
export const GUARD_SLOW_VERSION = '1.1.0';

/** A stored `slow_mode_seconds` as an interval; 0 for none (or a value that isn't offered). */
export function slowSeconds(v: unknown): number {
	return typeof v === 'number' && v > 0 && (SLOW_MODE_OPTIONS as readonly number[]).includes(v)
		? v
		: 0;
}

/**
 * The interval in force where a post goes (pure): the thread's own when it has one, else its
 * category's; null when neither has one.
 */
export function slowModeOf(
	category: { slow_mode_seconds?: number | null } | null | undefined,
	thread?: { slow_mode_seconds?: number | null } | null
): { seconds: number; scope: 'thread' | 'category' } | null {
	const own = slowSeconds(thread?.slow_mode_seconds);
	if (own) return { seconds: own, scope: 'thread' };
	const cat = slowSeconds(category?.slow_mode_seconds);
	return cat ? { seconds: cat, scope: 'category' } : null;
}

/** The seconds a slow-mode refusal says are left (`montada:slow:<n>` anywhere); null otherwise. */
export function slowRefusalSeconds(message: unknown): number | null {
	const m = typeof message === 'string' ? /montada:slow:(\d{1,6})/.exec(message) : null;
	const n = m ? Number(m[1]) : NaN;
	return Number.isInteger(n) && n > 0 ? n : null;
}

/** A post dmart refused for slow mode: the writer may post there again in `seconds`. */
export class SlowModeError extends Error {
	constructor(readonly seconds: number) {
		super(`montada:slow:${seconds}`);
	}
}

/** `e` as a SlowModeError when it is a slow-mode refusal; `e` itself otherwise. */
export function asSlowMode(e: unknown): unknown {
	const n = slowRefusalSeconds(e instanceof Error ? e.message : null);
	return n === null ? e : new SlowModeError(n);
}

/** An interval as its label's i18n key and value: 10 s, 1 min, 1 h. */
export function slowLabel(seconds: number): { key: string; n: number } {
	if (seconds >= 3600 && seconds % 3600 === 0) return { key: 'slowmode.hours', n: seconds / 3600 };
	if (seconds >= 60 && seconds % 60 === 0) return { key: 'slowmode.minutes', n: seconds / 60 };
	return { key: 'slowmode.seconds', n: seconds };
}

/** A countdown as m:ss (h:mm:ss from an hour). */
export function countdown(seconds: number): string {
	const s = Math.max(0, Math.ceil(seconds));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const ss = String(s % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Whether `a` (x.y.z) is at least `b`. */
function versionAtLeast(a: string, b: string): boolean {
	const pa = a.split('.').map(Number);
	const pb = b.split('.').map(Number);
	for (let i = 0; i < 3; i++) {
		const x = pa[i] || 0;
		const y = pb[i] || 0;
		if (x !== y) return x > y;
	}
	return true;
}

/**
 * Whether the forum's montada_guard enforces slow mode (pure): installed for `space`, on, and a
 * version that has it (an older guard ignores the setting).
 */
export function guardSlowMode(status: MontadaStatus | null, space: string): boolean {
	const g = status?.space === space ? status.plugins.montada_guard : undefined;
	return (
		!!g?.active && typeof g.version === 'string' && versionAtLeast(g.version, GUARD_SLOW_VERSION)
	);
}
