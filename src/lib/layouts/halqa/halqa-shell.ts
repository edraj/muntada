/*
 * Halqa's public shell, loaded lazily through `shellParts` (this file name names its chunk, so a
 * forum on another layout is seen not to request it): the icon rail, the conversation list column
 * and the chat pane.
 */
import { addHalqaMessages } from '$lib/i18n/halqa';
import type { ShellParts } from '../types';
import Shell from './Shell.svelte';

// Halqa's words, before any of its parts renders.
addHalqaMessages();

export const shell: ShellParts = { Shell };
