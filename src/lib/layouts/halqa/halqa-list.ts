/*
 * Halqa's list parts, loaded lazily through `listParts` (this file name names its chunk): the
 * conversation rows, their heading and a category's intro.
 */
import { addHalqaMessages } from '$lib/i18n/halqa';
import type { ListParts } from '../types';
import CategoryIntro from './CategoryIntro.svelte';
import ListHeading from './ListHeading.svelte';
import ThreadTable from './ThreadTable.svelte';

// Halqa's words, before any of its parts renders.
addHalqaMessages();

export const list: ListParts = { ListHeading, ThreadTable, CategoryIntro };
