import { describe, it, expect, afterEach, vi } from 'vitest';
import { actionFor, useShortcuts, KEYMAP } from './keyboard.svelte';

type Ev = Parameters<typeof actionFor>[0];
const ev = (
	key: string,
	target: EventTarget | null = document.body,
	extra: Partial<Ev> = {}
): Ev => ({
	key,
	code: '',
	shiftKey: false,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	isComposing: false,
	target,
	...extra
});
const el = (html: string) => {
	const host = document.createElement('div');
	host.innerHTML = html;
	document.body.appendChild(host);
	return host.firstElementChild as HTMLElement;
};
const press = (key: string, target: EventTarget = document.body) =>
	target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

afterEach(() => {
	document.body.innerHTML = '';
	document.documentElement.removeAttribute('dir');
});

describe('actionFor', () => {
	it('maps every key in the keymap', () => {
		expect(Object.keys(KEYMAP).sort()).toEqual([
			'/',
			'?',
			'Enter',
			'Escape',
			'f',
			'j',
			'k',
			'n',
			'o',
			'q',
			'r'
		]);
	});
	it('maps j and ? on the body', () => {
		expect(actionFor(ev('j'))).toBe('next');
		expect(actionFor(ev('?'))).toBe('help');
		expect(actionFor(ev('x'))).toBeNull();
		// Unanswered is gone, and its key with it
		expect(actionFor(ev('u'))).toBeNull();
	});
	it('ignores editable targets', () => {
		for (const html of [
			'<input>',
			'<textarea></textarea>',
			'<select></select>',
			'<div contenteditable="true"></div>',
			'<div contenteditable="true"><span id="x">a</span></div>'
		]) {
			const t = el(html);
			const target = t.querySelector('#x') ?? t;
			expect(actionFor(ev('j', target))).toBeNull();
		}
	});
	it('ignores targets inside an open dialog', () => {
		const d = el('<div role="dialog"><p id="p">x</p></div>');
		expect(actionFor(ev('j', d.querySelector('#p')))).toBeNull();
	});
	it('ignores targets inside menus, listboxes, comboboxes and alert dialogs', () => {
		for (const role of ['menu', 'listbox', 'combobox', 'alertdialog']) {
			const host = el(`<div role="${role}"><span id="x">x</span></div>`);
			expect(actionFor(ev('j', host.querySelector('#x'))), role).toBeNull();
		}
		expect(actionFor(ev('j', el('<input role="combobox">')))).toBeNull();
	});
	it('works with an Arabic keyboard layout, through the physical key', () => {
		// Arabic (101) layout: j→ت, k→ن, o→خ, r→ق, q→ض, n→ى, f→ب, /→ظ, ?→؟
		const ar: [string, string, boolean, string][] = [
			['ت', 'KeyJ', false, 'next'],
			['ن', 'KeyK', false, 'prev'],
			['خ', 'KeyO', false, 'open'],
			['ق', 'KeyR', false, 'reply'],
			['ض', 'KeyQ', false, 'quote'],
			['ى', 'KeyN', false, 'new'],
			['ب', 'KeyF', false, 'follow'],
			['ظ', 'Slash', false, 'search'],
			['؟', 'Slash', true, 'help']
		];
		for (const [key, code, shiftKey, action] of ar)
			expect(actionFor(ev(key, document.body, { code, shiftKey })), `${key} ${code}`).toBe(action);
	});
	it('prefers the typed character when it is a mapped key', () => {
		// a layout whose J key types k: the character wins
		expect(actionFor(ev('k', document.body, { code: 'KeyJ' }))).toBe('prev');
		// an unmapped character on an unmapped key does nothing
		expect(actionFor(ev('ح', document.body, { code: 'KeyH' }))).toBeNull();
		expect(actionFor(ev('x', document.body, { code: 'KeyX' }))).toBeNull();
		// on a Latin layout, Shift+J types J: not a shortcut
		expect(actionFor(ev('J', document.body, { code: 'KeyJ', shiftKey: true }))).toBeNull();
	});
	it('ignores modifiers and IME composition', () => {
		expect(actionFor(ev('j', document.body, { ctrlKey: true }))).toBeNull();
		expect(actionFor(ev('j', document.body, { metaKey: true }))).toBeNull();
		expect(actionFor(ev('j', document.body, { altKey: true }))).toBeNull();
		expect(actionFor(ev('j', document.body, { isComposing: true }))).toBeNull();
	});
	it('lets native activation win for Enter on buttons and links', () => {
		expect(actionFor(ev('Enter'))).toBe('open');
		expect(actionFor(ev('Enter', el('<button>b</button>')))).toBeNull();
		expect(actionFor(ev('Enter', el('<a href="/x">a</a>')))).toBeNull();
	});
	it('is unaffected by rtl', () => {
		document.documentElement.setAttribute('dir', 'rtl');
		expect(actionFor(ev('j'))).toBe('next');
	});
});

describe('useShortcuts', () => {
	it('calls handlers and cleanup removes them', () => {
		const next = vi.fn();
		const off = useShortcuts({ next });
		press('j');
		expect(next).toHaveBeenCalledTimes(1);
		off();
		press('j');
		expect(next).toHaveBeenCalledTimes(1);
	});
	it('a later registration shadows earlier ones per action until cleaned up', () => {
		const outerNext = vi.fn();
		const outerReply = vi.fn();
		const innerNext = vi.fn();
		const offOuter = useShortcuts({ next: outerNext, reply: outerReply });
		const offInner = useShortcuts({ next: innerNext });
		press('j');
		press('r');
		expect(innerNext).toHaveBeenCalledTimes(1);
		expect(outerNext).not.toHaveBeenCalled();
		expect(outerReply).toHaveBeenCalledTimes(1);
		offInner();
		press('j');
		expect(outerNext).toHaveBeenCalledTimes(1);
		offOuter();
	});
	it('does not fire from inputs', () => {
		const next = vi.fn();
		const off = useShortcuts({ next });
		press('j', el('<input>'));
		expect(next).not.toHaveBeenCalled();
		off();
	});
});
