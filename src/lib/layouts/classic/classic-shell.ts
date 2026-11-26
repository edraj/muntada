/*
 * Classic's public shell, loaded lazily through `shellParts` (this file name names its chunk, so a
 * Default forum is seen not to request it).
 */
import { addClassicMessages } from '$lib/i18n/classic';
import type { ShellParts } from '../types';
import Shell from './Shell.svelte';

// Classic's words, before any of its parts renders.
addClassicMessages();

export const shell: ShellParts = { Shell };
