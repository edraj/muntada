// How many people show each member tag, for the tag list and the delete confirm: one read of
// /badges shared through the cache (refreshed when the bookkeeping writes /badges).
import { countTagHolders } from '$lib/forum/admin/memberTags';
import { SUB } from '$lib/model/paths';
import { cached } from '$lib/state/cache.svelte';

export const tagHolders = () => cached('admin:tag-holders', [SUB.badges], countTagHolders);
