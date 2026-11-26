/*
 * Classic's list parts, loaded lazily through `listParts` (this file name names its chunk):
 * its thread table, list heading and category intro.
 */
import { addClassicMessages } from '$lib/i18n/classic';
import type { ListParts } from '../types';
import CategoryIntro from './CategoryIntro.svelte';
import ListHeading from './ListHeading.svelte';
import ThreadTable from './ThreadTable.svelte';

// Classic's words, before any of its parts renders.
addClassicMessages();

export const list: ListParts = { ListHeading, ThreadTable, CategoryIntro };
