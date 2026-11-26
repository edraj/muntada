import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
	type EditorState,
	type Extension,
	type Range,
	StateEffect,
	StateField
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { mentionParts } from '$lib/markdown';

/** Decides whether an image URL may be shown, and returns what to load (null: show the text). */
export type MediaResolver = (url: string) => string | null;
export type MarkClass = 'strong' | 'em' | 'strike' | 'spoiler' | 'code' | 'link' | 'url' | 'dim';
export type LineClass = 'h1' | 'h2' | 'h3' | 'h4' | 'quote' | 'codeblock' | 'li' | 'table';
export type PreviewSpan =
	| { kind: 'hide'; from: number; to: number } // a Markdown mark, removed from view
	| { kind: 'mark'; from: number; to: number; cls: MarkClass }
	| { kind: 'line'; at: number; cls: LineClass } // `at` = the line's start
	| { kind: 'bullet'; from: number; to: number } // `-` `*` `+` list marker → bullet glyph
	| { kind: 'rule'; from: number; to: number } // `---` → horizontal line
	| { kind: 'image'; at: number; src: string; alt: string } // block under the line ending at `at`
	| { kind: 'mention'; from: number; to: number; name: string };

const HEADING: Record<string, LineClass> = {
	ATXHeading1: 'h1',
	ATXHeading2: 'h2',
	ATXHeading3: 'h3',
	ATXHeading4: 'h4',
	ATXHeading5: 'h4',
	ATXHeading6: 'h4',
	SetextHeading1: 'h1',
	SetextHeading2: 'h2'
};

const INLINE_MARKS: Record<string, { cls: MarkClass; mark: string }> = {
	Emphasis: { cls: 'em', mark: 'EmphasisMark' },
	StrongEmphasis: { cls: 'strong', mark: 'EmphasisMark' },
	Strikethrough: { cls: 'strike', mark: 'StrikethroughMark' },
	Spoiler: { cls: 'spoiler', mark: 'SpoilerMark' }, // syntax.ts
	InlineCode: { cls: 'code', mark: 'CodeMark' }
};

/** A tag or comment inside an HTML block; the text between stays undimmed. */
const HTML_TAG = /<!--[\s\S]*?-->|<\/?[A-Za-z][^<>]*>/g;

/** Where `@name` is plain text: not code, a link or an image. */
const NO_MENTION = new Set([
	'InlineCode',
	'FencedCode',
	'CodeBlock',
	'Link',
	'Image',
	'Autolink',
	'URL',
	'HTMLBlock',
	'HTMLTag',
	'InlineMath' // syntax.ts: a formula mentions no one
]);

/**
 * An image's destination as the post view loads it (marked, then the HTML it writes): without its
 * `<…>`, with `\` escapes resolved, URI-encoded and with character references (`&amp;`) decoded.
 * Null where marked shows no image.
 */
export function imageUrl(raw: string): string | null {
	let url = raw.trim();
	if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
	url = url.replace(/\\([\p{P}\p{S}])/gu, '$1');
	try {
		url = encodeURI(url).replace(/%25/g, '%');
	} catch {
		return null;
	}
	if (!url.includes('&')) return url;
	// a textarea's content is text only: its character references decode, no element is made
	const decoder = document.createElement('textarea');
	decoder.innerHTML = url;
	return decoder.value;
}

/** The lines the caret or selection is on (while focused): their marks show as typed. */
function activeLines(state: EditorState, focused: boolean): Set<number> {
	const active = new Set<number>();
	if (!focused) return active;
	const { doc } = state;
	for (const r of state.selection.ranges) {
		const last = doc.lineAt(r.to).number;
		for (let n = doc.lineAt(r.from).number; n <= last; n++) active.add(n);
	}
	return active;
}

/**
 * Whether a selection-only change from `before` to `after` leaves previewSpans as it was: the
 * caret stays on the same lines and none of them holds an @ (a mention's chip depends on
 * whether the caret touches it). Then the decorations are kept instead of rebuilt.
 */
export function caretMoveKeepsPreview(
	before: EditorState,
	after: EditorState,
	focused: boolean
): boolean {
	const was = activeLines(before, focused);
	const now = activeLines(after, focused);
	if (was.size !== now.size) return false;
	for (const n of now) {
		if (!was.has(n)) return false;
		if (after.doc.line(n).text.includes('@')) return false;
	}
	return true;
}

export function previewSpans(
	state: EditorState,
	focused: boolean,
	media: MediaResolver
): PreviewSpan[] {
	const { doc } = state;
	const spans: PreviewSpan[] = [];
	const lineStarts = new Set<string>();
	const noMention: [number, number][] = [];

	const active = activeLines(state, focused);
	const touched = (from: number, to: number) => {
		const last = doc.lineAt(to).number;
		for (let n = doc.lineAt(from).number; n <= last; n++) if (active.has(n)) return true;
		return false;
	};
	const hide = (from: number, to: number) => {
		if (from < to && !touched(from, to)) spans.push({ kind: 'hide', from, to });
	};
	const mark = (from: number, to: number, cls: MarkClass) => {
		if (from < to) spans.push({ kind: 'mark', from, to, cls });
	};
	const line = (at: number, cls: LineClass) => {
		const key = `${at}:${cls}`;
		if (lineStarts.has(key)) return;
		lineStarts.add(key);
		spans.push({ kind: 'line', at, cls });
	};
	const lines = (from: number, to: number, cls: LineClass) => {
		const last = doc.lineAt(to).number;
		for (let n = doc.lineAt(from).number; n <= last; n++) line(doc.line(n).from, cls);
	};
	/** A mark and the single space after it (`## `, `> `). */
	const hideWithSpace = (m: SyntaxNode) =>
		hide(m.from, m.to + (doc.sliceString(m.to, m.to + 1) === ' ' ? 1 : 0));

	const tree = ensureSyntaxTree(state, doc.length, 200) ?? syntaxTree(state);
	tree.iterate({
		enter: (ref) => {
			const name = ref.name;
			const node = ref.node;
			if (NO_MENTION.has(name)) noMention.push([ref.from, ref.to]);

			const inline = INLINE_MARKS[name];
			if (inline) {
				mark(ref.from, ref.to, inline.cls);
				for (const m of node.getChildren(inline.mark)) hide(m.from, m.to);
				return;
			}
			if (HEADING[name]) {
				if (name.startsWith('ATX')) {
					line(doc.lineAt(ref.from).from, HEADING[name]);
					const [open, ...rest] = node.getChildren('HeaderMark');
					if (open) hideWithSpace(open);
					for (const m of rest) hide(m.from, m.to);
				} else {
					const underline = node.getChildren('HeaderMark').at(-1);
					const end = underline ? underline.from - 1 : ref.to;
					lines(ref.from, Math.max(ref.from, end), HEADING[name]);
					if (underline) mark(underline.from, underline.to, 'dim');
				}
				return;
			}
			switch (name) {
				case 'Link': {
					const marks = node.getChildren('LinkMark');
					if (marks.length < 2) return;
					mark(marks[0].to, marks[1].from, 'link');
					if (!node.getChild('URL')) return;
					hide(marks[0].from, marks[0].to);
					hide(marks[1].from, ref.to);
					return;
				}
				case 'Image': {
					const marks = node.getChildren('LinkMark');
					const url = node.getChild('URL');
					const dest = url ? imageUrl(doc.sliceString(url.from, url.to)) : null;
					const src = dest === null ? null : media(dest);
					// An image only the resolver allows; otherwise its Markdown stays as text.
					if (src === null || marks.length < 2) return false;
					spans.push({
						kind: 'image',
						at: doc.lineAt(ref.to).to,
						src,
						alt: doc.sliceString(marks[0].to, marks[1].from)
					});
					hide(ref.from, ref.to);
					return false;
				}
				case 'URL': {
					const parent = node.parent?.name;
					if (parent !== 'Link' && parent !== 'Image') mark(ref.from, ref.to, 'url');
					return;
				}
				case 'Blockquote':
					lines(ref.from, ref.to, 'quote');
					return;
				case 'QuoteMark':
					hideWithSpace(node);
					return;
				case 'ListItem':
					line(doc.lineAt(ref.from).from, 'li');
					return;
				case 'ListMark':
					if (node.parent?.parent?.name === 'BulletList' && !touched(ref.from, ref.to))
						spans.push({ kind: 'bullet', from: ref.from, to: ref.to });
					return;
				case 'HorizontalRule':
					if (!touched(ref.from, ref.to)) spans.push({ kind: 'rule', from: ref.from, to: ref.to });
					return;
				case 'FencedCode':
					lines(ref.from, ref.to, 'codeblock');
					for (const m of node.getChildren('CodeMark')) mark(m.from, m.to, 'dim');
					for (const m of node.getChildren('CodeInfo')) mark(m.from, m.to, 'dim');
					return;
				case 'CodeBlock':
					lines(ref.from, ref.to, 'codeblock');
					return;
				case 'Table':
					lines(ref.from, ref.to, 'table');
					// Cells stay raw text so the monospace columns line up.
					return false;
				case 'HTMLTag':
					mark(ref.from, ref.to, 'dim');
					return false;
				case 'HTMLBlock':
					for (const t of doc.sliceString(ref.from, ref.to).matchAll(HTML_TAG))
						mark(ref.from + t.index, ref.from + t.index + t[0].length, 'dim');
					return false;
			}
		}
	});

	// Mentions: found in the text outside code and links, and a chip only while no caret or
	// selection touches the name, so typing never grows a chip around the word. Mentions come in
	// document order, so one sweep over the code and link ranges (sorted by start) tells whether
	// one contains a mention: it does when the furthest end among the ranges starting at or
	// before the mention reaches past it.
	const ranges = focused ? state.selection.ranges : [];
	noMention.sort((a, b) => a[0] - b[0]);
	let next = 0;
	let reach = -1;
	const inCodeOrLink = (from: number, to: number) => {
		while (next < noMention.length && noMention[next][0] <= from)
			reach = Math.max(reach, noMention[next++][1]);
		return reach >= to;
	};
	for (let n = 1; n <= doc.lines; n++) {
		const l = doc.line(n);
		if (!l.text.includes('@')) continue;
		let at = l.from;
		for (const part of mentionParts(l.text)) {
			const from = at;
			const to = (at += part.text.length);
			if (!part.mention) continue;
			if (inCodeOrLink(from, to)) continue;
			if (ranges.some((r) => r.from <= to && r.to >= from)) continue;
			spans.push({ kind: 'mention', from, to, name: part.mention });
		}
	}
	return spans;
}

class BulletWidget extends WidgetType {
	eq() {
		return true;
	}
	toDOM() {
		const el = document.createElement('span');
		el.className = 'cm-md-bullet';
		el.textContent = '•';
		return el;
	}
}

class RuleWidget extends WidgetType {
	eq() {
		return true;
	}
	toDOM() {
		const el = document.createElement('span');
		el.className = 'cm-md-rule';
		return el;
	}
}

class ImageWidget extends WidgetType {
	constructor(
		readonly src: string,
		readonly alt: string
	) {
		super();
	}
	eq(other: ImageWidget) {
		return other.src === this.src && other.alt === this.alt;
	}
	/**
	 * The img sits in a box of its own: a failed load swaps it for its alt text inside the box.
	 * Swapping the widget's root itself would change the content's children, which CodeMirror reads
	 * as typing and writes into the text.
	 */
	toDOM() {
		const box = document.createElement('div');
		box.className = 'cm-md-image-box';
		const img = document.createElement('img');
		img.className = 'cm-md-image';
		img.src = this.src;
		img.alt = this.alt;
		img.addEventListener('error', () => {
			const dim = document.createElement('span');
			dim.className = 'cm-md-dim';
			dim.textContent = this.alt;
			img.replaceWith(dim);
		});
		box.appendChild(img);
		return box;
	}
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const rule = Decoration.replace({ widget: new RuleWidget() });
const hidden = Decoration.replace({});

function decorations(state: EditorState, media: MediaResolver): DecorationSet {
	const focused = state.field(focusField);
	const out: Range<Decoration>[] = [];
	for (const s of previewSpans(state, focused, media)) {
		switch (s.kind) {
			case 'hide':
				out.push(hidden.range(s.from, s.to));
				break;
			case 'mark':
				out.push(Decoration.mark({ class: `cm-md-${s.cls}` }).range(s.from, s.to));
				break;
			case 'line':
				out.push(Decoration.line({ class: `cm-md-${s.cls}` }).range(s.at));
				break;
			case 'bullet':
				out.push(bullet.range(s.from, s.to));
				break;
			case 'rule':
				out.push(rule.range(s.from, s.to));
				break;
			case 'image':
				out.push(
					Decoration.widget({ widget: new ImageWidget(s.src, s.alt), side: 1, block: true }).range(
						s.at
					)
				);
				break;
			case 'mention':
				out.push(
					Decoration.mark({
						tagName: 'a',
						class: 'cm-md-mention',
						attributes: { 'data-mention': s.name, dir: 'auto' }
					}).range(s.from, s.to)
				);
				break;
		}
	}
	return Decoration.set(out, true);
}

/** Focus came (true) or went: the caret's lines show their marks only while focused. */
export const setFocused = StateEffect.define<boolean>();
const focusField = StateField.define<boolean>({
	create: () => false,
	update: (value, tr) => {
		for (const e of tr.effects) if (e.is(setFocused)) return e.value;
		return value;
	}
});

/** State field of decorations from previewSpans, plus the focus tracking it needs. */
export function livePreview(media: MediaResolver): Extension {
	const field = StateField.define<DecorationSet>({
		create: (state) => decorations(state, media),
		update: (value, tr) => {
			if (
				tr.docChanged ||
				tr.effects.some((e) => e.is(setFocused)) ||
				syntaxTree(tr.state) !== syntaxTree(tr.startState)
			)
				return decorations(tr.state, media);
			// a caret move within the same lines, away from mentions, changes nothing shown
			if (
				tr.selection &&
				!caretMoveKeepsPreview(tr.startState, tr.state, tr.state.field(focusField))
			)
				return decorations(tr.state, media);
			return value;
		},
		provide: (f) => EditorView.decorations.from(f)
	});
	return [
		focusField,
		EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
		field
	];
}
