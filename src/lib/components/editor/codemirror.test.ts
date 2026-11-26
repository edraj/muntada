import { afterEach, describe, it, expect, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import {
	contentAttributes,
	createEditor,
	diffChange,
	editSpec,
	type EditorCallbacks,
	type EditorHandle
} from './codemirror';
import type { MediaResolver } from './livePreview';
import { toggleWrap } from './markdownEdits';

// jsdom has no layout: CodeMirror's measuring asks ranges for rectangles it doesn't provide.
type RectsRange = { getClientRects?: () => DOMRect[]; getBoundingClientRect?: () => DOMRect };
const rangeProto = Range.prototype as unknown as RectsRange;
rangeProto.getClientRects ??= () => [];
rangeProto.getBoundingClientRect ??= () => new DOMRect();

const frame = () => new Promise((done) => setTimeout(done, 50));

let mounted: { handle: EditorHandle; parent: HTMLElement }[] = [];
afterEach(() => {
	for (const m of mounted) {
		m.handle.destroy();
		m.parent.remove();
	}
	mounted = [];
});

/** The real editor in jsdom, with every callback a spy. */
function mount(doc: string, media: MediaResolver = (u) => u) {
	const parent = document.createElement('div');
	document.body.appendChild(parent);
	const on = {
		onchange: vi.fn(),
		oncaret: vi.fn(),
		onkeydown: vi.fn(() => false),
		onpaste: vi.fn(() => false),
		ondragover: vi.fn(() => false),
		ondragleave: vi.fn(),
		ondrop: vi.fn(() => false),
		onblur: vi.fn(),
		onscroll: vi.fn()
	} satisfies EditorCallbacks;
	const handle = createEditor(
		parent,
		doc,
		{ label: 'Reply', disabled: false, invalid: false },
		media,
		on
	);
	mounted.push({ handle, parent });
	return { parent, handle, on };
}

describe('an image that fails to load', () => {
	it('shows its alt text dimmed and leaves the text as it was', async () => {
		const doc = 'before\n![lamp](/missing.png)\nafter';
		const { parent, handle, on } = mount(doc);
		const img = parent.querySelector('img.cm-md-image');
		expect(img).not.toBeNull();
		img!.dispatchEvent(new Event('error'));
		await frame();
		expect(handle.text()).toBe(doc);
		expect(on.onchange).not.toHaveBeenCalled();
		expect(parent.querySelector('.cm-md-image-box .cm-md-dim')?.textContent).toBe('lamp');
		// nothing redrew the widget, so no new img waits to fail again
		expect(parent.querySelector('img.cm-md-image')).toBeNull();
	});
});

describe('editSpec', () => {
	it('applies the edit and its selection', () => {
		const s = EditorState.create({ doc: 'see docs' }).update(
			editSpec({ from: 4, to: 8, insert: '[docs](u)', selStart: 5, selEnd: 9 })
		).state;
		expect(s.doc.toString()).toBe('see [docs](u)');
		expect(s.selection.main.anchor).toBe(5);
		expect(s.selection.main.head).toBe(9);
	});

	it('is one undo step that brings back the text and the selection', () => {
		let state = EditorState.create({
			doc: 'word',
			selection: { anchor: 0, head: 4 },
			extensions: [history()]
		});
		state = state.update(editSpec(toggleWrap({ text: 'word', start: 0, end: 4 }, '**'))).state;
		expect(state.doc.toString()).toBe('**word**');
		undo({ state, dispatch: (tr) => (state = tr.state) });
		expect(state.doc.toString()).toBe('word');
		expect(state.selection.main.anchor).toBe(0);
		expect(state.selection.main.head).toBe(4);
	});
});

describe('diffChange', () => {
	it('finds the minimal change', () => {
		expect(diffChange('abc', 'abXc')).toEqual({ from: 2, to: 2, insert: 'X' });
		expect(diffChange('hello world', 'hello')).toEqual({ from: 5, to: 11, insert: '' });
		expect(diffChange('', 'x')).toEqual({ from: 0, to: 0, insert: 'x' });
		expect(diffChange('same', 'same')).toBeNull();
	});
});

describe('contentAttributes', () => {
	it('keeps phone typing aids and the combobox', () => {
		const a = contentAttributes({ label: 'Reply', disabled: false, invalid: false });
		expect(a).toMatchObject({
			spellcheck: 'true',
			autocorrect: 'on',
			autocapitalize: 'sentences',
			writingsuggestions: 'true',
			dir: 'auto',
			'aria-label': 'Reply',
			'aria-autocomplete': 'list'
		});
		expect(a).not.toHaveProperty('aria-invalid');
		expect(a).not.toHaveProperty('aria-controls');
		expect(a).not.toHaveProperty('aria-activedescendant');
		const b = contentAttributes({
			label: 'Reply',
			disabled: false,
			invalid: true,
			listbox: { controls: 'm', active: 'm-0' }
		});
		expect(b).toMatchObject({
			'aria-invalid': 'true',
			'aria-controls': 'm',
			'aria-activedescendant': 'm-0'
		});
	});
});

describe('the editor in the page', () => {
	it('gives each line its own direction, so a code block can read left to right', () => {
		const { parent } = mount('مرحبا');
		const view = EditorView.findFromDOM(parent)!;
		expect(view.state.facet(EditorView.perLineTextDirection)).toBe(true);
	});

	it('still shows the marks on the caret line after a reset while focused', async () => {
		const { parent, handle } = mount('');
		handle.focus();
		await frame();
		const view = EditorView.findFromDOM(parent)!;
		expect(view.hasFocus).toBe(true);
		handle.reset('**bold**');
		await frame();
		expect(view.hasFocus).toBe(true);
		// the caret is at the end of the only line: its `**` stay in view, as while typing
		expect(parent.querySelector('.cm-line')?.textContent).toBe('**bold**');
		expect(parent.querySelector('.cm-md-strong')).not.toBeNull();
	});
});
