/*
 * Saha's public shell, loaded lazily through `shellParts` (this file name names its chunk, so a
 * forum on another layout is seen not to request it): the header bar, the lists and categories
 * column, and the side column.
 */
import { addSahaMessages } from '$lib/i18n/saha';
import type { ShellParts } from '../types';
import Shell from './Shell.svelte';

// Saha's words, before any of its parts renders.
addSahaMessages();

export const shell: ShellParts = { Shell };
