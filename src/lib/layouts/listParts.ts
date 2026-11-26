/**
 * The list surface of the layout registry (registry.svelte.ts): the import of the thread lists, a
 * category page and search.
 */
import { list } from './default/list';
import { surfaceRegistry } from './registry.svelte';
import type { ListParts } from './types';

/** The list parts of `key`'s layout, or null while a lazily loaded layout is still loading. */
export const listParts = surfaceRegistry<ListParts>(
	{ default: list },
	{
		default: async () => list,
		classic: () => import('./classic/classic-list').then((m) => m.list),
		saha: () => import('./saha/saha-list').then((m) => m.list),
		jawab: () => import('./jawab/jawab-list').then((m) => m.list),
		halqa: () => import('./halqa/halqa-list').then((m) => m.list)
	}
);
