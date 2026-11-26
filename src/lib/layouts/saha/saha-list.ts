/*
 * Saha's list parts, loaded lazily through `listParts` (this file name names its chunk): the feed
 * of cards, its heading and a category's intro.
 */
import { addSahaMessages } from '$lib/i18n/saha';
import type { ListParts } from '../types';
import CategoryIntro from './CategoryIntro.svelte';
import ListHeading from './ListHeading.svelte';
import ThreadTable from './ThreadTable.svelte';

// Saha's words, before any of its parts renders.
addSahaMessages();

export const list: ListParts = { ListHeading, ThreadTable, CategoryIntro };
