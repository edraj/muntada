import { afterNavigate } from '$app/navigation';
import { MediaQuery } from 'svelte/reactivity';
import { i18n } from '$lib/i18n';

/**
 * A rail row (spec §6.1), shared by the public rail and the admin rail: rounded, 14.5px, a card
 * tint on hover, and the current page in the card color, semibold, with an inset ring.
 */
export const RAIL_ITEM =
	'flex items-center gap-2.5 rounded-lg text-[14.5px] text-foreground outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:ring-1 aria-[current=page]:ring-border aria-[current=page]:ring-inset';

/**
 * How a rail folds (spec §6.1): wide from 1024px; from 768 to 1023px an icon rail that expands
 * over the page on demand. Escape, focus or a click leaving it, or a navigation folds it again.
 * `nav` and `toggle` are the rail and its expand/collapse button (bound by RailFrame). Make one
 * with `useRailFold()` in a component; `desktop` is injectable for tests.
 */
export class RailFold {
	expanded = $state(false);
	nav = $state<HTMLElement | null>(null);
	toggle = $state<HTMLElement | null>(null);
	readonly #desktop: { readonly current: boolean };

	constructor(desktop: { readonly current: boolean } = new MediaQuery('min-width: 1024px')) {
		this.#desktop = desktop;
	}

	/** 1024px and up: always wide, no toggle. */
	get desktop(): boolean {
		return this.#desktop.current;
	}

	/** Labels and names show: from 1024px, or while expanded below it. */
	get wide(): boolean {
		return this.desktop || this.expanded;
	}

	/** Expanded over the page (below 1024px). */
	get overlay(): boolean {
		return this.expanded && !this.desktop;
	}

	/** Where menus open beside the icon rail: towards the page (the rail mirrors in RTL). */
	get beside(): 'left' | 'right' {
		return i18n.dir === 'rtl' ? 'left' : 'right';
	}

	/** Outside the rail and outside its menus (they render in a portal). */
	away = (t: EventTarget | null): boolean =>
		t instanceof Element && !this.nav?.contains(t) && !t.closest('[role="menu"]');

	/** A press outside the expanded rail folds it (for `<svelte:window onpointerdown>`). */
	onpointerdown = (e: PointerEvent): void => {
		if (this.overlay && this.away(e.target)) this.expanded = false;
	};

	/**
	 * While the rail `el` is expanded over the page: focus leaving it folds it (it must not cover
	 * the focused control), and Escape folds it wherever focus is, handing focus back to the toggle
	 * when it was in the rail. Escape is heard on window in the capture phase, so the global Esc
	 * ("back") never sees it; an open menu or dialog closes first. Returns the teardown.
	 */
	listen(el: HTMLElement): () => void {
		const onfocusout = (e: FocusEvent) => {
			if (this.away(e.relatedTarget)) this.expanded = false;
		};
		const onkeydown = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || e.defaultPrevented) return;
			if (e.target instanceof Element && e.target.closest('[role="menu"], [role="dialog"]')) return;
			e.preventDefault();
			const focusWasHere =
				el.contains(document.activeElement) || document.activeElement === document.body;
			this.expanded = false;
			if (focusWasHere) this.toggle?.focus();
		};
		el.addEventListener('focusout', onfocusout);
		window.addEventListener('keydown', onkeydown, true);
		return () => {
			el.removeEventListener('focusout', onfocusout);
			window.removeEventListener('keydown', onkeydown, true);
		};
	}
}

/** A RailFold wired to the component that calls it (during its init): navigation folds it. */
export function useRailFold(): RailFold {
	const fold = new RailFold();
	afterNavigate(() => {
		fold.expanded = false;
	});
	$effect(() => {
		const el = fold.nav;
		if (fold.overlay && el) return fold.listen(el);
	});
	return fold;
}
