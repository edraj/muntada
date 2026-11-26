/**
 * Bulk moderation's toolbars (round 3), loaded on demand: a thread list and a thread page are
 * drawn for visitors too, so the toolbars, their dialogs and the actions they run (bulk.ts and the
 * moderation code behind it) load only when a moderator presses Select or Select replies. Each
 * part is imported once; a failed import is forgotten, so the next press tries again.
 */
import type RepliesBulk from './RepliesBulk.svelte';
import type ThreadsBulk from './ThreadsBulk.svelte';

class BulkParts {
	ThreadsBulk = $state.raw<typeof ThreadsBulk | null>(null);
	RepliesBulk = $state.raw<typeof RepliesBulk | null>(null);
}

type Name = keyof BulkParts;

const LOADERS: { [K in Name]: () => Promise<{ default: NonNullable<BulkParts[K]> }> } = {
	ThreadsBulk: () => import('./ThreadsBulk.svelte'),
	RepliesBulk: () => import('./RepliesBulk.svelte')
};

export const bulkParts = new BulkParts();

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
const loading = new Map<Name, Promise<void>>();

/** Imports one toolbar (once); resolves when it is in, rejects when its import failed. */
export function loadBulkPart(name: Name): Promise<void> {
	if (bulkParts[name]) return Promise.resolve();
	let p = loading.get(name);
	if (!p) {
		p = LOADERS[name]().then(
			(m) => {
				(bulkParts as Record<Name, unknown>)[name] = m.default;
			},
			(e: unknown) => {
				loading.delete(name);
				throw e;
			}
		);
		loading.set(name, p);
	}
	return p;
}
