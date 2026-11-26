/**
 * The category index surface of the layout registry (registry.svelte.ts): the import of the
 * categories page and the home page. Apart from the list parts, so the categories page doesn't
 * download the thread table and the list pages don't download the category table.
 */
import { categoryIndex } from './default/categoryIndex';
import { surfaceRegistry } from './registry.svelte';
import type { IndexParts } from './types';

/** The category index of `key`'s layout, or null while a lazily loaded layout is still loading. */
export const indexParts = surfaceRegistry<IndexParts>(
	{ default: categoryIndex },
	{
		default: async () => categoryIndex,
		classic: () => import('./classic/classic-index').then((m) => m.categoryIndex),
		// Saha's category index is Default's (no lazy entry of its own)
		saha: async () => categoryIndex,
		// so is Jawab's
		jawab: async () => categoryIndex,
		// and Halqa's (its wide pane draws Default's index)
		halqa: async () => categoryIndex
	},
	'forum' // the index pages draw in the forum's layout
);
