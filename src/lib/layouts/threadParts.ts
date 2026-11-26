/** The thread surface of the layout registry (registry.svelte.ts): the thread page's import. */
import { thread } from './default/thread';
import { surfaceRegistry } from './registry.svelte';
import type { ThreadParts } from './types';

/** The thread view of `key`'s layout, or null while a lazily loaded layout is still loading. */
export const threadParts = surfaceRegistry<ThreadParts>(
	{ default: thread },
	{
		default: async () => thread,
		classic: () => import('./classic/classic-thread').then((m) => m.thread),
		saha: () => import('./saha/saha-thread').then((m) => m.thread),
		jawab: () => import('./jawab/jawab-thread').then((m) => m.thread),
		halqa: () => import('./halqa/halqa-thread').then((m) => m.thread)
	}
);
