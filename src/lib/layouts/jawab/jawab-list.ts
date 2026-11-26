/*
 * Jawab's list parts, loaded lazily through `listParts` (this file name names its chunk): the
 * question list, its heading and a category's intro.
 */
import { addJawabMessages } from '$lib/i18n/jawab';
import type { ListParts } from '../types';
import CategoryIntro from './CategoryIntro.svelte';
import ListHeading from './ListHeading.svelte';
import ThreadTable from './ThreadTable.svelte';

// Jawab's words, before any of its parts renders.
addJawabMessages();

export const list: ListParts = { ListHeading, ThreadTable, CategoryIntro };
