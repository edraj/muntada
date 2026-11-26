/*
 * Jawab's public shell, loaded lazily through `shellParts` (this file name names its chunk): the
 * header with the lists, the content with the right column on list pages, and the slim footer.
 */
import { addJawabMessages } from '$lib/i18n/jawab';
import type { ShellParts } from '../types';
import Shell from './Shell.svelte';

// Jawab's words, before any of its parts renders.
addJawabMessages();

export const shell: ShellParts = { Shell };
