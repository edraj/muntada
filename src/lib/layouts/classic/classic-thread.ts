/*
 * Classic's thread view (layout themes spec §6.5), loaded lazily through `threadParts` (this file
 * name names its chunk).
 */
import { addClassicMessages } from '$lib/i18n/classic';
import ThreadView from './ThreadView.svelte';
import type { ThreadParts } from '../types';

// Classic's words, before any of its parts renders.
addClassicMessages();

export const thread: ThreadParts = { ThreadView };
