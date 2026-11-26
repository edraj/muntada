import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn() }));

import { i18n } from '$lib/i18n';
import { RAIL_ITEM, RailFold } from './railFold.svelte';

/** A rail below 1024px (or from it, with `desktop`), mounted with a toggle and a link. */
function setup(desktop = false) {
	document.body.innerHTML = `
		<nav id="rail"><button id="toggle">toggle</button><a id="inside" href="/x">x</a></nav>
		<button id="outside">outside</button>
		<div role="menu"><button id="menuitem">item</button></div>
		<div role="dialog"><input id="field" /></div>`;
	const fold = new RailFold({ current: desktop });
	const nav = document.getElementById('rail')!;
	fold.nav = nav;
	fold.toggle = document.getElementById('toggle');
	return { fold, nav, el: (id: string) => document.getElementById(id)! };
}

const escape = (target: Element | Window = window) => {
	const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
	target.dispatchEvent(e);
	return e;
};

describe('RailFold: modes', () => {
	it('is wide and never an overlay from 1024px', () => {
		const { fold } = setup(true);
		expect(fold.wide).toBe(true);
		fold.expanded = true;
		expect(fold.overlay).toBe(false);
	});

	it('is an icon rail below 1024px until expanded, then an overlay', () => {
		const { fold } = setup(false);
		expect(fold.wide).toBe(false);
		expect(fold.overlay).toBe(false);
		fold.expanded = true;
		expect(fold.wide).toBe(true);
		expect(fold.overlay).toBe(true);
	});

	it('opens menus towards the page: right in LTR, left in RTL', () => {
		const { fold } = setup();
		const dir = i18n.dir;
		try {
			i18n.dir = 'ltr';
			expect(fold.beside).toBe('right');
			i18n.dir = 'rtl';
			expect(fold.beside).toBe('left');
		} finally {
			i18n.dir = dir;
		}
	});
});

describe('RailFold: what counts as leaving the rail', () => {
	it('is anything outside the rail and outside its (portalled) menus', () => {
		const { fold, el } = setup();
		expect(fold.away(el('outside'))).toBe(true);
		expect(fold.away(el('inside'))).toBe(false);
		expect(fold.away(el('menuitem'))).toBe(false);
		expect(fold.away(null)).toBe(false);
	});

	it('folds on a press outside while expanded over the page, not on one inside', () => {
		const { fold, el } = setup();
		fold.expanded = true;
		fold.onpointerdown({ target: el('inside') } as unknown as PointerEvent);
		expect(fold.expanded).toBe(true);
		fold.onpointerdown({ target: el('outside') } as unknown as PointerEvent);
		expect(fold.expanded).toBe(false);
	});

	it('ignores presses from 1024px, where it never covers the page', () => {
		const { fold, el } = setup(true);
		fold.expanded = true;
		fold.onpointerdown({ target: el('outside') } as unknown as PointerEvent);
		expect(fold.expanded).toBe(true);
	});
});

describe('RailFold.listen', () => {
	let stop: (() => void) | null = null;
	let ctx: ReturnType<typeof setup>;

	beforeEach(() => {
		ctx = setup();
		ctx.fold.expanded = true;
		stop = ctx.fold.listen(ctx.nav);
	});

	afterEach(() => {
		stop?.();
		stop = null;
	});

	it('folds when focus leaves the rail, not when it moves inside it or into its menu', () => {
		const { fold, el } = ctx;
		el('inside').focus();
		el('toggle').focus();
		expect(fold.expanded).toBe(true);
		el('menuitem').focus();
		expect(fold.expanded).toBe(true);
		el('inside').focus();
		el('outside').focus();
		expect(fold.expanded).toBe(false);
	});

	it('folds on Escape and hands focus back to the toggle when it was in the rail', () => {
		const { fold, el } = ctx;
		el('inside').focus();
		const e = escape(el('inside'));
		expect(e.defaultPrevented).toBe(true);
		expect(fold.expanded).toBe(false);
		expect(document.activeElement).toBe(el('toggle'));
	});

	it('leaves Escape to an open menu or dialog', () => {
		const { fold, el } = ctx;
		const fromMenu = escape(el('menuitem'));
		const fromDialog = escape(el('field'));
		expect(fromMenu.defaultPrevented).toBe(false);
		expect(fromDialog.defaultPrevented).toBe(false);
		expect(fold.expanded).toBe(true);
	});

	it('ignores other keys and an Escape already handled', () => {
		const { fold } = ctx;
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
		const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
		handled.preventDefault();
		window.dispatchEvent(handled);
		expect(fold.expanded).toBe(true);
	});

	it('stops listening once torn down', () => {
		const { fold } = ctx;
		stop?.();
		stop = null;
		escape();
		expect(fold.expanded).toBe(true);
	});
});

describe('RAIL_ITEM', () => {
	it('marks the current page with the card color, semibold and an inset ring', () => {
		for (const c of [
			'rounded-lg',
			'text-[14.5px]',
			'hover:bg-card',
			'aria-[current=page]:bg-card',
			'aria-[current=page]:font-semibold',
			'aria-[current=page]:ring-inset'
		]) {
			expect(RAIL_ITEM.split(' ')).toContain(c);
		}
	});
});
