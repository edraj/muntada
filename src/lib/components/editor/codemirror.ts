import {
	history,
	historyKeymap,
	insertNewline,
	isolateHistory,
	standardKeymap
} from '@codemirror/commands';
import { LanguageSupport } from '@codemirror/language';
import {
	Annotation,
	Compartment,
	EditorSelection,
	EditorState,
	type Extension,
	Prec,
	type TransactionSpec
} from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { livePreview, setFocused, type MediaResolver } from './livePreview';
import type { Sel, TextEdit } from './markdownEdits';
import { forumMarkdown } from './syntax';

export interface EditorConfig {
	label: string;
	placeholder?: string;
	disabled: boolean;
	invalid: boolean;
	/** While the mention list is open: its id and the highlighted option's id. */
	listbox?: { controls: string; active?: string };
}

export interface EditorCallbacks {
	onchange(doc: string): void; // the person changed the text (never for replace/reset)
	oncaret(): void; // the text or the selection changed
	onkeydown(e: KeyboardEvent): boolean; // true = handled (the handler calls preventDefault)
	onpaste(e: ClipboardEvent): boolean;
	ondragover(e: DragEvent): boolean;
	ondragleave(): void;
	ondrop(e: DragEvent): boolean;
	onblur(): void;
	onscroll(): void;
}

export interface EditorHandle {
	text(): string;
	sel(): Sel;
	apply(e: TextEdit): void; // one undo step, focuses, scrolls the selection into view
	replace(text: string): void; // an outside change kept as one undo step (minimal diff)
	reset(text: string): void; // an outside change with fresh undo history, caret at the end
	configure(c: EditorConfig): void;
	caretBottom(): number | null; // the caret's bottom edge in viewport px
	focus(): void;
	focusEnd(): void;
	destroy(): void;
}

/** Marks a change that came from outside (the parent's text), not from the person typing. */
const external = Annotation.define<boolean>();

/** A TextEdit as one transaction: its changes and selection, its own undo step. */
export function editSpec(e: TextEdit): TransactionSpec {
	return {
		changes: { from: e.from, to: e.to, insert: e.insert },
		selection: EditorSelection.single(e.selStart, e.selEnd),
		annotations: isolateHistory.of('full'),
		userEvent: 'input.format'
	};
}

/** The smallest single change that turns `a` into `b`, or null when they are equal. */
export function diffChange(
	a: string,
	b: string
): { from: number; to: number; insert: string } | null {
	if (a === b) return null;
	let from = 0;
	const max = Math.min(a.length, b.length);
	while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
	let endA = a.length;
	let endB = b.length;
	while (endA > from && endB > from && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
		endA--;
		endB--;
	}
	return { from, to: endA, insert: b.slice(from, endB) };
}

/**
 * The attributes of the editable element: one direction for the box, phone typing aids (Safari's
 * inline predictions too: CodeMirror turns them all off), combobox. CodeMirror's translate="no"
 * stays.
 */
export function contentAttributes(c: EditorConfig): Record<string, string> {
	const a: Record<string, string> = {
		spellcheck: 'true',
		autocorrect: 'on',
		autocapitalize: 'sentences',
		writingsuggestions: 'true',
		dir: 'auto',
		'aria-label': c.label,
		'aria-autocomplete': 'list'
	};
	if (c.invalid) a['aria-invalid'] = 'true';
	if (c.listbox) {
		a['aria-controls'] = c.listbox.controls;
		if (c.listbox.active) a['aria-activedescendant'] = c.listbox.active;
	}
	return a;
}

function configExtension(c: EditorConfig): Extension {
	return [
		EditorView.contentAttributes.of(contentAttributes(c)),
		EditorState.readOnly.of(c.disabled),
		EditorView.editable.of(!c.disabled),
		c.placeholder ? placeholder(c.placeholder) : []
	];
}

const MONO = 'ui-monospace, monospace';
const rows = 'calc(var(--editor-rows) * 1.5em + 1rem)';

/** The in-place look, from the post view's `.md` (PostItem.svelte): theme tokens only. */
const theme = EditorView.theme({
	'&': { font: 'inherit' },
	'&.cm-focused': { outline: 'none' },
	// the content holds the minimum height, so a click anywhere in the empty box lands in it
	'.cm-scroller': {
		fontFamily: 'inherit',
		lineHeight: '1.5',
		maxHeight: `max(50vh, ${rows})`,
		overflow: 'auto'
	},
	'.cm-content': {
		boxSizing: 'border-box',
		minHeight: rows,
		padding: '0.5rem 0.75rem',
		caretColor: 'var(--foreground)'
	},
	// CodeMirror pads lines on the physical sides (`0 2px 0 6px`), which a right-to-left box would
	// shift; the content's own padding is enough
	'.cm-line': { paddingInline: '0' },
	'.cm-placeholder': { color: 'var(--muted-foreground)' },
	'.cm-md-strong': { fontWeight: '600' },
	'.cm-md-em': { fontStyle: 'italic' },
	'.cm-md-strike': { textDecoration: 'line-through' },
	// shown to its author: tinted, as a revealed spoiler is in the post
	'.cm-md-spoiler': {
		background: 'color-mix(in oklab, var(--muted-foreground) 22%, transparent)',
		borderRadius: 'calc(var(--radius) - 4px)'
	},
	'.cm-md-code': {
		background: 'var(--muted)',
		borderRadius: 'calc(var(--radius) - 4px)',
		padding: '0.1em 0.3em',
		fontFamily: MONO,
		fontSize: '0.85em'
	},
	'.cm-md-link, .cm-md-url': {
		color: 'var(--primary)',
		textDecoration: 'underline',
		textUnderlineOffset: '2px'
	},
	'.cm-md-dim': { color: 'var(--muted-foreground)' },
	'.cm-md-h1': { fontSize: '1.3em', fontWeight: '600', lineHeight: '1.35' },
	'.cm-md-h2': { fontSize: '1.18em', fontWeight: '600', lineHeight: '1.35' },
	'.cm-md-h3': { fontSize: '1.08em', fontWeight: '600', lineHeight: '1.35' },
	'.cm-md-h4': { fontSize: '1em', fontWeight: '600', lineHeight: '1.35' },
	'.cm-md-quote': {
		borderInlineStart: '3px solid var(--border)',
		paddingInlineStart: '0.85em',
		color: 'var(--muted-foreground)'
	},
	// code reads left to right in an Arabic post too, as the post view's `pre` does
	'.cm-md-codeblock': {
		background: 'var(--muted)',
		fontFamily: MONO,
		fontSize: '0.85em',
		direction: 'ltr',
		textAlign: 'start',
		paddingInline: '0.75em'
	},
	'.cm-md-table': { fontFamily: MONO },
	'.cm-md-li': { paddingInlineStart: '0.5em' },
	'.cm-md-bullet': { color: 'var(--muted-foreground)' },
	'.cm-md-rule': {
		display: 'inline-block',
		width: '100%',
		borderTop: '1px solid var(--border)',
		verticalAlign: 'middle'
	},
	'.cm-md-image': {
		display: 'block',
		maxWidth: '100%',
		maxHeight: '240px',
		borderRadius: 'calc(var(--radius) - 2px)',
		marginBlock: '0.25em'
	},
	'.cm-md-mention': {
		background: 'color-mix(in oklab, var(--primary) 12%, transparent)',
		borderRadius: 'calc(var(--radius) - 4px)',
		padding: '0 0.2em',
		color: 'var(--primary)',
		unicodeBidi: 'isolate'
	}
});

export function createEditor(
	parent: HTMLElement,
	doc: string,
	config: EditorConfig,
	media: MediaResolver,
	on: EditorCallbacks
): EditorHandle {
	const configured = new Compartment();
	let current = config;

	const extensions = (): Extension[] => [
		history(),
		Prec.highest(
			EditorView.domEventHandlers({
				keydown: (e) => on.onkeydown(e),
				paste: (e) => on.onpaste(e),
				dragover: (e) => on.ondragover(e),
				dragleave: () => {
					on.ondragleave();
				},
				drop: (e) => on.ondrop(e),
				blur: () => {
					on.onblur();
				},
				scroll: () => {
					on.onscroll();
				}
			})
		),
		Prec.high(keymap.of([{ key: 'Enter', run: insertNewline, shift: insertNewline }])),
		// not defaultKeymap: it binds Mod-Enter, Mod-i and Escape
		keymap.of([...standardKeymap, ...historyKeymap]),
		// LanguageSupport, not markdown(): that pulls in the HTML, CSS and JavaScript languages
		new LanguageSupport(forumMarkdown),
		EditorView.lineWrapping,
		// each line's own CSS direction steers the caret: a code line is left to right
		EditorView.perLineTextDirection.of(true),
		theme,
		livePreview(media),
		configured.of(configExtension(current)),
		EditorView.updateListener.of((u) => {
			if (u.docChanged && !u.transactions.some((t) => t.annotation(external)))
				on.onchange(u.state.doc.toString());
			if (u.docChanged || u.selectionSet) on.oncaret();
		})
	];

	const view = new EditorView({
		parent,
		state: EditorState.create({
			doc,
			selection: { anchor: doc.length },
			extensions: extensions()
		})
	});

	return {
		text: () => view.state.doc.toString(),
		sel() {
			const { from, to } = view.state.selection.main;
			return { text: view.state.doc.toString(), start: from, end: to };
		},
		apply(e) {
			view.dispatch({ ...editSpec(e), scrollIntoView: true });
			view.focus();
		},
		replace(text) {
			const change = diffChange(view.state.doc.toString(), text);
			if (!change) return;
			view.dispatch({
				changes: change,
				annotations: [external.of(true), isolateHistory.of('full')]
			});
		},
		reset(text) {
			view.setState(
				EditorState.create({
					doc: text,
					selection: { anchor: text.length },
					extensions: extensions()
				})
			);
			// the new state starts unfocused, and CodeMirror only announces a change of focus
			if (view.hasFocus) view.dispatch({ effects: setFocused.of(true) });
		},
		configure(c) {
			current = c;
			view.dispatch({ effects: configured.reconfigure(configExtension(c)) });
		},
		caretBottom() {
			const r = view.coordsAtPos(view.state.selection.main.head);
			return r ? r.bottom : null;
		},
		focus: () => view.focus(),
		focusEnd() {
			view.dispatch({
				selection: { anchor: view.state.doc.length },
				scrollIntoView: true
			});
			view.focus();
		},
		destroy: () => view.destroy()
	};
}
