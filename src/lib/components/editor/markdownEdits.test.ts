import { describe, expect, it } from 'vitest';
import {
	applyEdit,
	ariaKeys,
	codeEdit,
	continueList,
	detailsBlock,
	diagramBlock,
	DIVIDER,
	formulaEdit,
	hasShortcut,
	insertBlock,
	keysLabel,
	linkEdit,
	pasteLink,
	shortcutFor,
	tableBlock,
	toggleHeading,
	toggleLines,
	toggleWrap,
	type Sel,
	type TextEdit
} from './markdownEdits';

const sel = (text: string, start: number, end = start): Sel => ({ text, start, end });
const run = (s: Sel, e: TextEdit | null) =>
	e && { text: applyEdit(s.text, e), sel: [e.selStart, e.selEnd] };

describe('toggleWrap', () => {
	it('wraps, and unwraps from outside or inside', () => {
		expect(run(sel('a word b', 2, 6), toggleWrap(sel('a word b', 2, 6), '**'))).toEqual({
			text: 'a **word** b',
			sel: [4, 8]
		});
		expect(run(sel('a **word** b', 4, 8), toggleWrap(sel('a **word** b', 4, 8), '**'))).toEqual({
			text: 'a word b',
			sel: [2, 6]
		});
		expect(run(sel('a **word** b', 2, 10), toggleWrap(sel('a **word** b', 2, 10), '**'))).toEqual({
			text: 'a word b',
			sel: [2, 6]
		});
	});
	it('puts the caret between empty marks', () => {
		expect(run(sel('ab', 1), toggleWrap(sel('ab', 1), '~~'))).toEqual({
			text: 'a~~~~b',
			sel: [3, 3]
		});
	});
	it('wraps a spoiler in || and unwraps it', () => {
		expect(run(sel('the end', 4, 7), toggleWrap(sel('the end', 4, 7), '||'))).toEqual({
			text: 'the ||end||',
			sel: [6, 9]
		});
		expect(run(sel('the ||end||', 6, 9), toggleWrap(sel('the ||end||', 6, 9), '||'))).toEqual({
			text: 'the end',
			sel: [4, 7]
		});
		expect(run(sel('ab', 1), toggleWrap(sel('ab', 1), '||'))).toEqual({
			text: 'a||||b',
			sel: [3, 3]
		});
	});
	it('italic inside bold wraps rather than unwrapping the bold', () => {
		expect(run(sel('a **w** b', 4, 5), toggleWrap(sel('a **w** b', 4, 5), '_'))).toEqual({
			text: 'a **_w_** b',
			sel: [5, 6]
		});
	});
});

describe('toggleLines', () => {
	const t = (s: Sel, k: 'quote' | 'bullet' | 'numbered') => run(s, toggleLines(s, k));
	it('adds and removes list and quote markers', () => {
		expect(t(sel('one\ntwo', 0, 7), 'bullet')?.text).toBe('- one\n- two');
		expect(t(sel('- one\n- two', 0, 11), 'bullet')?.text).toBe('one\ntwo');
		expect(t(sel('one\n\ntwo', 0, 8), 'numbered')?.text).toBe('1. one\n\n2. two');
		expect(t(sel('1. a\n2. b', 0, 9), 'numbered')?.text).toBe('a\nb');
		expect(t(sel('a\n\nb', 0, 4), 'quote')?.text).toBe('> a\n>\n> b');
	});
	it('marks only unmarked lines, and swaps the other list kind', () => {
		expect(t(sel('- one\ntwo', 0, 9), 'bullet')?.text).toBe('- one\n- two');
		expect(t(sel('- a\n- b', 0, 7), 'numbered')?.text).toBe('1. a\n2. b');
	});
	it('a collapsed caret acts on its line and moves with it', () => {
		expect(t(sel('x\nhello', 4), 'quote')).toEqual({ text: 'x\n> hello', sel: [6, 6] });
	});
});

describe('toggleHeading', () => {
	const h = (s: Sel, l: 2 | 3 | 4) => run(s, toggleHeading(s, l));
	it('sets, switches and removes a heading level', () => {
		expect(h(sel('Title', 2), 2)).toEqual({ text: '## Title', sel: [5, 5] });
		expect(h(sel('## Title', 5), 2)).toEqual({ text: 'Title', sel: [2, 2] });
		expect(h(sel('## Title', 5), 3)).toEqual({ text: '### Title', sel: [6, 6] });
		expect(h(sel('#### x', 5), 2)).toEqual({ text: '## x', sel: [3, 3] });
		expect(h(sel('a\nb', 0, 3), 3)?.text).toBe('### a\n### b');
	});
});

describe('codeEdit and linkEdit', () => {
	it('code: inline toggle, fenced block over lines', () => {
		expect(run(sel('a b', 2, 3), codeEdit(sel('a b', 2, 3)))).toEqual({
			text: 'a `b`',
			sel: [3, 4]
		});
		expect(run(sel('a `b`', 3, 4), codeEdit(sel('a `b`', 3, 4)))).toEqual({
			text: 'a b',
			sel: [2, 3]
		});
		expect(run(sel('x\ny', 0, 3), codeEdit(sel('x\ny', 0, 3)))).toEqual({
			text: '```\nx\ny\n```',
			sel: [4, 7]
		});
	});
	it('link: selects the URL to type, or the label of a selected URL', () => {
		expect(run(sel('see docs', 4, 8), linkEdit(sel('see docs', 4, 8)))).toEqual({
			text: 'see [docs](https://)',
			sel: [11, 19]
		});
		expect(run(sel('https://a.io', 0, 12), linkEdit(sel('https://a.io', 0, 12)))).toEqual({
			text: '[https://a.io](https://a.io)',
			sel: [1, 13]
		});
		expect(run(sel('', 0), linkEdit(sel('', 0)))).toEqual({ text: '[](https://)', sel: [1, 1] });
	});
});

describe('insertBlock', () => {
	const b = (s: Sel, block: string, select?: [number, number]) =>
		run(s, insertBlock(s, block, select));
	it('gives a block its own paragraph (a divider never underlines the text above)', () => {
		expect(b(sel('abc', 3), DIVIDER)).toEqual({ text: 'abc\n\n---\n\n', sel: [10, 10] });
		expect(b(sel('abc\n', 4), DIVIDER)).toEqual({ text: 'abc\n\n---\n\n', sel: [10, 10] });
		expect(b(sel('', 0), DIVIDER)).toEqual({ text: '---\n\n', sel: [5, 5] });
		expect(b(sel('a\n\nb', 1), DIVIDER)).toEqual({ text: 'a\n\n---\n\nb', sel: [6, 6] });
	});
	it('selects inside the block when asked', () => {
		const t = tableBlock('Column 1', 'Column 2');
		expect(t).toEqual({
			block: '| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |',
			select: [2, 10]
		});
		expect(b(sel('', 0), t.block, t.select)?.sel).toEqual([2, 10]);
		expect(b(sel('text', 4), t.block, t.select)?.text).toBe(
			'text\n\n| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |\n\n'
		);
	});
	it('a collapsible section selects its summary', () => {
		expect(detailsBlock('Click to open', 'Hidden text')).toEqual({
			block: '<details>\n<summary>Click to open</summary>\n\nHidden text\n\n</details>',
			select: [19, 32]
		});
	});
});

describe('formulas and diagrams', () => {
	const f = (s: Sel) => run(s, formulaEdit(s, 'a^2'));
	it('makes a selection on one line inline math, without the spaces at its ends', () => {
		expect(f(sel('so x+1 here', 3, 6))).toEqual({ text: 'so $x+1$ here', sel: [4, 7] });
		expect(f(sel('so  x+1  here', 3, 9))).toEqual({ text: 'so  $x+1$  here', sel: [5, 8] });
	});
	it('otherwise starts a $$ block with the sample, or the lines selected, to type over', () => {
		expect(f(sel('', 0))).toEqual({ text: '$$\na^2\n$$\n\n', sel: [3, 6] });
		expect(f(sel('text', 4))).toEqual({ text: 'text\n\n$$\na^2\n$$\n\n', sel: [9, 12] });
		expect(f(sel('x = 1\ny = 2', 0, 11))?.text).toBe('$$\nx = 1\ny = 2\n$$\n\n');
	});
	it('a diagram is a ```mermaid flowchart, its lines selected', () => {
		const d = diagramBlock('Start', 'End');
		expect(d.block).toBe('```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```');
		expect(d.block.slice(...d.select)).toBe('flowchart LR\n  A[Start] --> B[End]');
	});
});

describe('continueList', () => {
	const c = (s: Sel) => run(s, continueList(s));
	it('continues each kind of marker', () => {
		expect(c(sel('- one', 5))).toEqual({ text: '- one\n- ', sel: [8, 8] });
		expect(c(sel('* a', 3))?.text).toBe('* a\n* ');
		expect(c(sel('+ a', 3))?.text).toBe('+ a\n+ ');
		expect(c(sel('1. a', 4))).toEqual({ text: '1. a\n2. ', sel: [8, 8] });
		expect(c(sel('9) a', 4))).toEqual({ text: '9) a\n10) ', sel: [9, 9] });
		expect(c(sel('- [x] done', 10))).toEqual({ text: '- [x] done\n- [ ] ', sel: [17, 17] });
		expect(c(sel('> q', 3))).toEqual({ text: '> q\n> ', sel: [6, 6] });
		expect(c(sel('  - nested', 10))).toEqual({ text: '  - nested\n  - ', sel: [15, 15] });
		expect(c(sel('x\n1. a', 6))).toEqual({ text: 'x\n1. a\n2. ', sel: [10, 10] });
		expect(c(sel('- مرحبا', 7))).toEqual({ text: '- مرحبا\n- ', sel: [10, 10] });
	});
	it('ends the list on an empty item', () => {
		expect(c(sel('- one\n- ', 8))).toEqual({ text: '- one\n\n', sel: [7, 7] });
		expect(c(sel('1. ', 3))).toEqual({ text: '', sel: [0, 0] });
		expect(c(sel('> ', 2))).toEqual({ text: '', sel: [0, 0] });
		expect(c(sel('- [ ] ', 6))).toEqual({ text: '', sel: [0, 0] });
		expect(c(sel('> a\n>', 5))).toEqual({ text: '> a\n\n', sel: [5, 5] });
	});
	it('treats ">x" as a quote line', () => {
		expect(c(sel('>x', 2))).toEqual({ text: '>x\n> ', sel: [5, 5] });
	});
	it('splits an item at the caret', () => {
		expect(c(sel('- abcd', 4))).toEqual({ text: '- ab\n- cd', sel: [7, 7] });
	});
	it('leaves Enter to the browser elsewhere', () => {
		expect(continueList(sel('plain', 5))).toBeNull();
		expect(continueList(sel('- one', 1))).toBeNull();
		expect(continueList(sel('- one', 0, 5))).toBeNull();
		expect(continueList(sel('-not', 4))).toBeNull();
	});
});

describe('pasteLink', () => {
	it('links the selected words to a pasted URL', () => {
		expect(run(sel('see docs', 4, 8), pasteLink(sel('see docs', 4, 8), 'https://a.io'))).toEqual({
			text: 'see [docs](https://a.io)',
			sel: [24, 24]
		});
		expect(pasteLink(sel('see docs', 4, 8), '  https://a.io\n')).not.toBeNull();
	});
	it('pastes normally otherwise', () => {
		for (const [s, p] of [
			[sel('see docs', 4), 'https://a.io'],
			[sel('https://b.io', 0, 12), 'https://a.io'],
			[sel('see docs', 4, 8), 'hello'],
			[sel('a\nb', 0, 3), 'https://a.io'],
			[sel('see docs', 4, 8), 'https://a.io https://b.io'],
			[sel('see docs', 4, 8), 'javascript:alert(1)']
		] as const)
			expect(pasteLink(s, p)).toBeNull();
	});
});

describe('shortcuts', () => {
	it('knows which toolbar actions have one', () => {
		expect(hasShortcut('bold')).toBe(true);
		expect(hasShortcut('quote')).toBe(true);
		for (const a of ['spoiler', 'heading2', 'table', 'divider', 'details'] as const)
			expect(hasShortcut(a), a).toBe(false);
	});

	const k = (
		code: string,
		key: string,
		o: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean; mac?: boolean } = {}
	) =>
		shortcutFor(
			{
				code,
				key,
				ctrlKey: !!o.ctrl,
				metaKey: !!o.meta,
				shiftKey: !!o.shift,
				altKey: !!o.alt
			},
			!!o.mac
		);
	it('matches the physical key, with Ctrl (or ⌘ on a Mac)', () => {
		expect(k('KeyB', 'b', { ctrl: true })).toBe('bold');
		expect(k('KeyB', 'b', { meta: true, mac: true })).toBe('bold');
		expect(k('KeyI', 'i', { ctrl: true })).toBe('italic');
		expect(k('KeyK', 'k', { ctrl: true })).toBe('link');
		expect(k('KeyE', 'e', { ctrl: true })).toBe('code');
		expect(k('KeyX', 'X', { ctrl: true, shift: true })).toBe('strike');
		expect(k('Digit7', '&', { ctrl: true, shift: true })).toBe('numbered');
		expect(k('Digit8', '*', { ctrl: true, shift: true })).toBe('bullet');
		expect(k('Period', '>', { ctrl: true, shift: true })).toBe('quote');
	});
	it('ignores AltGr chords, a wrong Shift, and plain keys', () => {
		expect(k('KeyE', 'e', { ctrl: true, alt: true })).toBeNull();
		expect(k('KeyB', 'b', { ctrl: true, shift: true })).toBeNull();
		expect(k('KeyX', 'x', { ctrl: true })).toBeNull();
		expect(k('KeyB', 'b')).toBeNull();
	});
	it('lets the typed letter decide on other Latin layouts, and the code on non-Latin ones', () => {
		expect(k('KeyI', 'c', { ctrl: true })).toBeNull(); // Dvorak copy
		expect(k('KeyB', 'لا', { ctrl: true })).toBe('bold');
		expect(k('KeyB', 'b', { ctrl: true })).toBe('bold');
		expect(k('Period', 'V', { ctrl: true, shift: true })).toBeNull();
		expect(k('Period', '>', { ctrl: true, shift: true })).toBe('quote');
		expect(k('Digit7', '&', { ctrl: true, shift: true })).toBe('numbered');
	});
	it('uses only ⌘ on a Mac and only Ctrl elsewhere', () => {
		expect(k('KeyB', 'b', { meta: true, mac: true })).toBe('bold');
		expect(k('KeyB', 'b', { ctrl: true, mac: true })).toBeNull();
		expect(k('KeyB', 'b', { ctrl: true })).toBe('bold');
		expect(k('KeyB', 'b', { meta: true })).toBeNull();
	});
	it('labels the keys for people and for assistive tech', () => {
		expect(keysLabel('strike', false)).toBe('Ctrl+Shift+X');
		expect(keysLabel('strike', true)).toBe('⌘⇧X');
		expect(keysLabel('bold', false)).toBe('Ctrl+B');
		expect(ariaKeys('quote', false)).toBe('Control+Shift+.');
		expect(ariaKeys('bold', true)).toBe('Meta+B');
	});
});

describe('regressions', () => {
	it('acts on an empty first line when the caret is at offset 0', () => {
		const s = sel('\nabc', 0);
		expect(run(s, toggleLines(s, 'quote'))?.text).toBe('>\nabc');
	});
	it('does not double-quote lines that already carry a quote', () => {
		const s = sel('> a\nb', 0, 6);
		expect(run(s, toggleLines(s, 'quote'))?.text).toBe('> a\n> b');
	});
});
