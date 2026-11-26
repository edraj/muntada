import ThreadTable from '$lib/components/lists/ThreadTable.svelte';
import type { ListParts } from '../types';
import CategoryIntro from './CategoryIntro.svelte';
import ListHeading from './ListHeading.svelte';

/** Default's list parts: the list heading, the ruled thread table and the category intro. */
export const list: ListParts = { ListHeading, ThreadTable, CategoryIntro };
