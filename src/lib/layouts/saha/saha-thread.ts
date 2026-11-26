/*
 * Saha's thread view (spec §6.3), loaded lazily through `threadParts` (this file name names its
 * chunk).
 */
import { addSahaMessages } from '$lib/i18n/saha';
import ThreadView from './ThreadView.svelte';
import type { ThreadParts } from '../types';

// Saha's words, before any of its parts renders.
addSahaMessages();

export const thread: ThreadParts = { ThreadView };
