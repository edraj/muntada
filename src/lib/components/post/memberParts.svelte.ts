/**
 * The parts of the thread page that only a signed-in person or a moderator runs: PostActions
 * (with its inline Editor and the delete and report dialogs), ReplyComposer, and ModMenu (with
 * moves). They are loaded once a session exists (the (front) layout calls `loadPartsFor` with
 * the session), so visitors never download them, and members get them at boot, long before a
 * thread renders. PostItem, the thread page and SideConversation render a part once its
 * reference is set; until then, nothing (the page keeps a quote made meanwhile, and
 * ReplyComposer takes it when it mounts).
 */
import type ModMenu from '$lib/components/moderation/ModMenu.svelte';
import type PostActions from './PostActions.svelte';
import type ReplyComposer from './ReplyComposer.svelte';

type Name = 'PostActions' | 'ReplyComposer' | 'ModMenu';

class Parts {
	PostActions = $state.raw<typeof PostActions | null>(null);
	ReplyComposer = $state.raw<typeof ReplyComposer | null>(null);
	ModMenu = $state.raw<typeof ModMenu | null>(null);
	/** The parts whose last import failed: the thread page says so, with a retry. */
	failed = $state.raw<Name[]>([]);
	/** The person's Retry presses: once one has failed too, the page offers a reload instead. */
	retries = $state(0);
}
type Loaders = { [K in Name]: () => Promise<{ default: NonNullable<Parts[K]> }> };

/** Who the parts are for: anyone signed in gets PostActions and ReplyComposer, moderators ModMenu. */
export interface PartsFor {
	user: unknown;
	access: { moderatesAny: boolean };
}

/** A set of parts loaded through `loaders` (exported for tests; the app uses `memberParts`). */
export function memberPartsWith(loaders: Loaders) {
	const parts = new Parts();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
	const loading = new Map<Name, Promise<void>>();

	/** Imports one part, once; a failed import is forgotten, so the next ask tries again. */
	function start(name: Name): void {
		if (parts[name] || loading.has(name)) return;
		loading.set(
			name,
			loaders[name]().then(
				(m) => {
					(parts as Record<Name, unknown>)[name] = m.default;
					parts.failed = parts.failed.filter((n) => n !== name);
				},
				(e: unknown) => {
					loading.delete(name);
					parts.failed = [...parts.failed.filter((n) => n !== name), name];
					console.warn(`montada: could not load ${name}`, e);
				}
			)
		);
	}

	/**
	 * Starts what `who` needs: PostActions and ReplyComposer once someone is signed in
	 * (PostActions shows for any session: a thread's author accepts an answer), and ModMenu once
	 * they moderate any category. Cheap to call again (each part is imported once).
	 */
	function loadPartsFor(who: PartsFor): void {
		if (who.user) {
			start('PostActions');
			start('ReplyComposer');
		}
		if (who.access.moderatesAny) start('ModMenu');
	}

	/** Imports the failed parts again (the page's Retry). */
	function retry(): void {
		parts.retries++;
		for (const name of parts.failed) start(name);
	}

	return { parts, loadPartsFor, retry };
}

const shared = memberPartsWith({
	PostActions: () => import('./PostActions.svelte'),
	ReplyComposer: () => import('./ReplyComposer.svelte'),
	ModMenu: () => import('$lib/components/moderation/ModMenu.svelte')
});

/** The loaded parts: each is null until its code is in. */
export const memberParts = shared.parts;
export const loadPartsFor = shared.loadPartsFor;
export const retryParts = shared.retry;
