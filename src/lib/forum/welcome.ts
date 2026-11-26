/*
 * The welcome checklist's reads (model/welcome.ts has the rules). Each is a shared cache entry,
 * and the card asks for one only once the member gets the card (new, not hidden, not done), so
 * nothing is read for anyone else. The profile and the follows come from the entries the rest of
 * the app reads (cachedProfile, cachedTopicFollows); these are the others.
 */
import { montadaPushKey } from '$lib/dmart/client';
import { prefsPath, profilePath } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { postCounts } from './postCounts';
import { deviceState, type DeviceState } from './push';
import { joinedAt } from './reads';

/**
 * When the member joined: the list pages' entry (same key, tags and options), so the home page
 * reads it once for both.
 */
export function cachedJoinedAt(user: string): Cached<Date | null> {
	return cached(`joined:${user}`, [profilePath(user)], () => joinedAt(user), {
		maxAgeMs: Infinity
	});
}

/**
 * Whether `user` has a live thread or reply in `scopes` (Access.scopes): their post count, one
 * aggregation per scope (a query at `/c` finds nothing for a member: grants are per tier). Any
 * post in those scopes invalidates it, so while the card shows it is read at most once a minute.
 */
export async function hasPosted(user: string, scopes: readonly string[]): Promise<boolean> {
	if (!scopes.length) return false;
	return ((await postCounts([user], scopes)).get(user) ?? 0) > 0;
}

/** hasPosted through the shared cache, tagged with the scopes. */
export function cachedPosted(user: string, scopes: readonly string[]): Cached<boolean> {
	return cached(
		`welcome:posted:${user}:${scopes.join('|')}`,
		[...scopes],
		() => hasPosted(user, scopes),
		{
			minIntervalMs: 60_000
		}
	);
}

/**
 * The forum's phone notification key for the signed-in member (montadaPushKey), or null when
 * Montada's push plugin doesn't answer: read once every ten minutes at most.
 */
export function cachedPushKey(user: string): Cached<string | null> {
	return cached(`welcome:push-key:${user}`, [], () => montadaPushKey(), {
		maxAgeMs: 10 * 60_000
	});
}

/** Where phone notifications stand on this browser for `user` (deviceState), tagged with their prefs. */
export function cachedPushDevice(user: string, key: string): Cached<DeviceState> {
	return cached(`welcome:push-device:${user}:${key}`, [prefsPath(user)], () =>
		deviceState(user, key)
	);
}
