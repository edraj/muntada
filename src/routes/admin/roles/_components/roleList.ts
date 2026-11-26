// How many people and groups hold each role shown on a page of the Roles list (rolesHolders: one
// count per role, one read of the groups), through the cache (refreshed when the bookkeeping
// writes /groups or /people).
import { rolesHolders } from '$lib/forum/admin/customRoles';
import { SUB } from '$lib/model/paths';
import { cached } from '$lib/state/cache.svelte';

export type Holders = Map<string, { people: number; groups: number }>;

export const holdersOf = (keys: readonly string[]) =>
	cached(`admin:role-holders:${keys.join(',')}`, [SUB.groups, SUB.people], (): Promise<Holders> =>
		rolesHolders(keys)
	);
