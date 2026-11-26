/*
 * Jawab's thread view (spec §7.3), loaded lazily through `threadParts` (this file name names its
 * chunk).
 */
import { addJawabMessages } from '$lib/i18n/jawab';
import ThreadView from './ThreadView.svelte';
import type { ThreadParts } from '../types';

// Jawab's words, before any of its parts renders.
addJawabMessages();

export const thread: ThreadParts = { ThreadView };
