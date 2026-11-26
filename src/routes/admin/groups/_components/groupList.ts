// Every group, for the group list: one read of /groups through the cache (refreshed when a save
// or a delete writes /groups).
import { listGroups } from '$lib/forum/admin/groups';
import { SUB } from '$lib/model/paths';
import { cached } from '$lib/state/cache.svelte';

export const groupList = () => cached('admin:groups', [SUB.groups], listGroups);
