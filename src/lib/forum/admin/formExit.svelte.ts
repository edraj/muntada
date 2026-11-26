// The ways out of a back-office form page (a new or edited member tag or group): Cancel, back to
// the list after a save, back to the list after a delete. Call formExit while the page's
// component initialises.
import { onDestroy } from 'svelte';
import { afterNavigate, goto } from '$app/navigation';
import { href } from '$lib/nav';
import { listBase, listPath, type AdminList } from './adminLists';

export interface FormExit {
	/** Saved or deleted: the page is on its way back to the list and leaves without asking. */
	readonly done: boolean;
	/** Back where the admin came from: a step back in history from the list (it keeps its scroll), else the list page `from()`. */
	cancel(): void;
	/** After a save: the list page `page` (the one that shows `key`), scrolled to its row. */
	finish(page: number, key: string): void;
	/** After a delete: the list page `from()`. */
	deleted(): void;
}

/**
 * The exits of a form page on `list`'s items; `from()` is the list page it was opened from.
 * A save or delete that ends after the admin left the page sets `done` but goes nowhere.
 */
export function formExit(list: AdminList, from: () => number): FormExit {
	let done = $state(false);
	/** Still shown: a save that ends after the admin left does not take them back to the list. */
	let alive = true;
	onDestroy(() => (alive = false));

	let cameFromList = false;
	afterNavigate(({ from: prev }) => {
		cameFromList = !!prev && prev.url.pathname.replace(/\/+$/, '') === href(listBase(list));
	});

	const toList = (path: `/${string}`) => {
		if (alive) void goto(href(path), { replaceState: true });
	};

	return {
		get done() {
			return done;
		},
		cancel() {
			if (cameFromList) history.back();
			else toList(listPath(list, from()));
		},
		finish(page, key) {
			done = true;
			toList(listPath(list, page, key));
		},
		deleted() {
			done = true;
			toList(listPath(list, from()));
		}
	};
}
