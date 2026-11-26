/** The shell surface of the layout registry (registry.svelte.ts): the front layout's import. */
import { shell } from './default/shell';
import { surfaceRegistry } from './registry.svelte';
import type { ShellParts } from './types';

/** The shell of `key`'s layout, or null while a lazily loaded layout is still loading. */
export const shellParts = surfaceRegistry<ShellParts>(
	{ default: shell },
	{
		default: async () => shell,
		classic: () => import('./classic/classic-shell').then((m) => m.shell),
		saha: () => import('./saha/saha-shell').then((m) => m.shell),
		jawab: () => import('./jawab/jawab-shell').then((m) => m.shell),
		halqa: () => import('./halqa/halqa-shell').then((m) => m.shell)
	},
	'forum' // the shell always follows the forum's layout
);
