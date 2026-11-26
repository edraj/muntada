import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import { renderMarkdown } from './markdown';
import { installSpoilers, spoilerClosers, spoilerEnd, spoilerMark } from './spoilers';

describe('spoilerMark', () => {
	it('opens before a non-space, closes after one, and is no mark in a run of three', () => {
		expect(spoilerMark('', 'a')).toEqual({ open: true, close: false });
		expect(spoilerMark('a', '')).toEqual({ open: false, close: true });
		expect(spoilerMark('a', 'b')).toEqual({ open: true, close: true });
		expect(spoilerMark(' ', ' ')).toEqual({ open: false, close: false });
		expect(spoilerMark('a', '|')).toBe(null);
	});
});

describe('spoilerClosers', () => {
	it('lists every || that can close, outside code and escapes', () => {
		expect(spoilerClosers('||a|| `b||` c\\|| d||')).toEqual([3, 18]);
		expect(spoilerClosers('a || b || c')).toEqual([]);
	});
	it('lets the renderer find a closer once per block', () => {
		const block = 'ab ||c|| d||';
		const closers = spoilerClosers(block);
		expect(closers).toEqual([6, 10]);
		expect(spoilerEnd(block.slice(3), closers, 3)).toBe(3);
		expect(spoilerEnd(block.slice(3))).toBe(3);
		expect(spoilerEnd(block.slice(9), closers, 9)).toBe(-1);
	});
});

describe('spoilerEnd', () => {
	it('finds the closing ||', () => {
		expect(spoilerEnd('||a|| b')).toBe(3);
		expect(spoilerEnd('||a b||')).toBe(5);
		expect(spoilerEnd('||a||b||')).toBe(3);
	});
	it('skips code spans and escapes inside', () => {
		expect(spoilerEnd('||a `b||` c||')).toBe(11);
		expect(spoilerEnd('||a ``b`||`` c||')).toBe(14);
		expect(spoilerEnd('||a\\||b||')).toBe(7);
		// an unclosed backtick is a backtick
		expect(spoilerEnd('||a `b||')).toBe(6);
	});
	it('is -1 without a spoiler at the start', () => {
		for (const src of ['', 'a||b||', '||||', '|| a||', '||a ||', '||a', '|||a||', '||a `b|| c`'])
			expect(spoilerEnd(src), src).toBe(-1);
	});
});

describe('installSpoilers', () => {
	let cleanup: (() => void) | undefined;
	afterEach(() => {
		cleanup?.();
		cleanup = undefined;
		document.body.replaceChildren();
	});

	function mount(md: string): HTMLElement {
		const host = document.createElement('div');
		host.innerHTML = renderMarkdown(md);
		document.body.append(host);
		cleanup = installSpoilers(document);
		return host.querySelector<HTMLElement>('span[data-spoiler]')!;
	}

	const revealed = (s: HTMLElement) => ({
		revealed: s.hasAttribute('data-revealed'),
		role: s.getAttribute('role'),
		label: s.getAttribute('aria-labelledby'),
		tabindex: s.getAttribute('tabindex')
	});

	it('reveals on click for good, and a link inside does not open on that click', () => {
		const s = mount('see ||the [end](/t/end) here||');
		const link = s.querySelector('a')!;
		const first = new MouseEvent('click', { bubbles: true, cancelable: true });
		link.dispatchEvent(first);
		expect(first.defaultPrevented).toBe(true);
		expect(revealed(s)).toEqual({ revealed: true, role: null, label: null, tabindex: '-1' });

		// revealed: plain text, a click does nothing to it
		const again = new MouseEvent('click', { bubbles: true, cancelable: true });
		s.dispatchEvent(again);
		expect(again.defaultPrevented).toBe(false);
		expect(s.hasAttribute('data-revealed')).toBe(true);
	});

	it.each(['Enter', ' '])('reveals on %j when focused', (key) => {
		const s = mount('||secret||');
		s.focus();
		expect(document.activeElement).toBe(s);
		const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
		s.dispatchEvent(e);
		expect(e.defaultPrevented).toBe(true);
		expect(revealed(s).revealed).toBe(true);
		// the focus stays on the revealed text
		expect(document.activeElement).toBe(s);
	});

	it('ignores other keys and keys handled already', () => {
		const s = mount('||secret||');
		s.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
		const handled = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
		handled.preventDefault();
		s.dispatchEvent(handled);
		expect(revealed(s).revealed).toBe(false);
	});

	it('stops listening after cleanup', () => {
		const s = mount('||secret||');
		cleanup?.();
		cleanup = undefined;
		s.click();
		expect(revealed(s).revealed).toBe(false);
	});
});
