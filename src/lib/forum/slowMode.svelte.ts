/*
 * Slow mode's reads and the composer's countdowns (model/slowMode.ts has the rules). The setting
 * is shown and offered once "Update forum" wrote its marker; members see it in force only while
 * the forum's montada_guard enforces it (/montada_api/status). A countdown starts when a member
 * posts somewhere slow mode is on, or when dmart refuses a post with the seconds left; it lives
 * in this tab, per category (or per thread, for a thread's own setting).
 */
import { getConfig } from '$lib/config';
import { getEntry, montadaStatus } from '$lib/dmart/client';
import { guardSlowMode, slowModeOf } from '$lib/model/slowMode';
import { SLOW_MODE_READY, SUB } from '$lib/model/paths';
import type { Category, Thread } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** Whether "Update forum" brought slow mode (its marker). */
export async function probeSlowMode(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, SLOW_MODE_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeSlowMode through the shared cache (the settings folder holds the marker). */
export function cachedSlowModeState(): Cached<MemberTagsState> {
	return cached('slowmode:state', [SUB.settings], probeSlowMode);
}

/** Whether the forum's montada_guard enforces slow mode (signed in only: the route needs a JWT). */
export async function probeSlowGuard(): Promise<boolean> {
	return guardSlowMode(await montadaStatus(), getConfig().space);
}

/** probeSlowGuard through the shared cache (a minute old at most). */
export function cachedSlowGuard(): Cached<boolean> {
	return cached('slowmode:guard', [], probeSlowGuard, { maxAgeMs: 60_000 });
}

/**
 * Where a countdown counts: the thread, when it has its own slow mode, else its category (a new
 * thread's countdown is its category's).
 */
export function slowScope(category: Category | null, thread?: Thread | null): string | null {
	if (!category) return null;
	const s = slowModeOf(category, thread?.body);
	if (!s) return null;
	return s.scope === 'thread' && thread
		? `t:${thread.ref.subpath}/${thread.shortname}`
		: `c:${category.key}`;
}

/** When each scope's countdown ends (epoch ms), in this tab. */
const waits = $state<Record<string, number>>({});

/** Starts (or restarts) a countdown of `seconds` in `scope`. */
export function startSlowWait(scope: string | null, seconds: number, now = Date.now()): void {
	if (scope && seconds > 0) waits[scope] = now + seconds * 1000;
}

/** When `scope`'s countdown ends; null when none runs. */
export function slowWaitUntil(scope: string | null, now = Date.now()): number | null {
	const until = scope ? waits[scope] : undefined;
	return until && until > now ? until : null;
}
