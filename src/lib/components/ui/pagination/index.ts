import Root from './pager.svelte';

/**
 * After a list changed page in place: brings the top of the list `el` into view (when it is
 * above the viewport, as it is after using the pager under it) and moves the focus to it, so
 * the next Tab reaches the new page's first item. `el` needs tabindex="-1".
 */
export function revealList(el: HTMLElement | null): void {
	if (!el) return;
	if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
	el.focus({ preventScroll: true });
}

export {
	Root,
	//
	Root as Pager
};
