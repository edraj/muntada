/*
 * Classic's category index, loaded lazily through `indexParts` (this file name names its chunk).
 */
import { addClassicMessages } from '$lib/i18n/classic';
import type { IndexParts } from '../types';
import CategoryIndex from './CategoryIndex.svelte';

// Classic's words, before any of its parts renders.
addClassicMessages();

export const categoryIndex: IndexParts = { CategoryIndex };
