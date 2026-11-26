/*
 * Halqa's thread view, the chat pane (spec 2026-12-03 §4), loaded lazily through `threadParts`
 * (this file name names its chunk).
 */
import { addHalqaMessages } from '$lib/i18n/halqa';
import ThreadView from './ThreadView.svelte';
import type { ThreadParts } from '../types';

// Halqa's words, before any of its parts renders.
addHalqaMessages();

// the author's replies waiting for review sit in the chat, above the docked reply box
export const thread: ThreadParts = { ThreadView, ownsWaiting: true };
