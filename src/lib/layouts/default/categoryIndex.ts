import CategoryTable from '$lib/components/lists/CategoryTable.svelte';
import type { IndexParts } from '../types';

/** Default's category index: the table of categories with their counts. */
export const categoryIndex: IndexParts = { CategoryIndex: CategoryTable };
