import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { LanguageSupport } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
	caretMoveKeepsPreview,
	previewSpans,
	type MediaResolver,
	type PreviewSpan
} from './livePreview';
import { forumMarkdown } from './syntax';

const st = (doc: string, anchor = doc.length, head = anchor) =>
	EditorState.create({
		doc,
		selection: { anchor, head },
		extensions: markdown({ base: markdownLanguage })
	});
const none: MediaResolver = () => null;
const spans = (
	doc: string,
	focused = true,
	anchor?: number,
	head?: number,
	media: MediaResolver = none
) => previewSpans(st(doc, anchor ?? doc.length, head ?? anchor ?? doc.length), focused, media);
const kinds = (s: PreviewSpan[], kind: PreviewSpan['kind']) => s.filter((x) => x.kind === kind);

describe('previewSpans', () => {
	it('hides bold marks off the caret line and keeps the bold', () => {
		const s = spans('**bold** text\nnext');
		expect(s).toContainEqual({ kind: 'hide', from: 0, to: 2 });
		expect(s).toContainEqual({ kind: 'hide', from: 6, to: 8 });
		expect(s).toContainEqual({ kind: 'mark', from: 0, to: 8, cls: 'strong' });
	});

	it('shows the marks on the caret line, still bold', () => {
		const s = spans('**bold** text\nnext', true, 3);
		expect(kinds(s, 'hide')).toEqual([]);
		expect(s).toContainEqual({ kind: 'mark', from: 0, to: 8, cls: 'strong' });
	});

	it('formats every line when not focused', () => {
		expect(spans('**bold** text\nnext', false, 3)).toContainEqual({
			kind: 'hide',
			from: 0,
			to: 2
		});
	});

	it('a selection over two lines shows the marks on both', () => {
		expect(kinds(spans('**a**\n**b**', true, 1, 8), 'hide')).toEqual([]);
	});

	it('formats a heading', () => {
		const s = spans('## Title\n\nx');
		expect(s).toContainEqual({ kind: 'line', at: 0, cls: 'h2' });
		expect(s).toContainEqual({ kind: 'hide', from: 0, to: 3 });
	});

	it('formats a link', () => {
		const s = spans('[docs](https://example.com)\n\nx');
		expect(s).toContainEqual({ kind: 'mark', from: 1, to: 5, cls: 'link' });
		expect(s).toContainEqual({ kind: 'hide', from: 0, to: 1 });
		expect(s).toContainEqual({ kind: 'hide', from: 5, to: 27 });
	});

	it('formats a quote', () => {
		const s = spans('> quote\n\nx');
		expect(s).toContainEqual({ kind: 'line', at: 0, cls: 'quote' });
		expect(s).toContainEqual({ kind: 'hide', from: 0, to: 2 });
	});

	it('shows the bullet off the caret line only', () => {
		const s = spans('- one\n\nx');
		expect(s).toContainEqual({ kind: 'bullet', from: 0, to: 1 });
		expect(s).toContainEqual({ kind: 'line', at: 0, cls: 'li' });
		expect(kinds(spans('- one', true, 5), 'bullet')).toEqual([]);
	});

	it('shows the divider off the caret line only', () => {
		expect(spans('x\n\n---\n\ny')).toContainEqual({ kind: 'rule', from: 3, to: 6 });
		expect(kinds(spans('x\n\n---\n\ny', true, 4), 'rule')).toEqual([]);
	});

	it('shows a pending image as its thumbnail', () => {
		const media: MediaResolver = (u) => (u === 'pending:abc' ? 'blob:x' : null);
		const doc = '![lamp](pending:abc)\n\nx';
		const s = spans(doc, true, undefined, undefined, media);
		expect(s).toContainEqual({ kind: 'image', at: 20, src: 'blob:x', alt: 'lamp' });
		expect(s).toContainEqual({ kind: 'hide', from: 0, to: 20 });
		const t = spans(doc, true, 20, 20, media);
		expect(t).toContainEqual({ kind: 'image', at: 20, src: 'blob:x', alt: 'lamp' });
		expect(kinds(t, 'hide')).toEqual([]);
	});

	it('asks about the URL as the post view loads it', () => {
		const asked: string[] = [];
		const media: MediaResolver = (u) => (asked.push(u), null);
		spans('![a](</b.png>)\n\n![c](/d\\_e.png)\n\n![f](/g.png?h=1&amp;i=2)\n\nx', true, 0, 0, media);
		expect(asked).toEqual(['/b.png', '/d_e.png', '/g.png?h=1&i=2']);
	});

	it('leaves a disallowed image as text', () => {
		const s = spans('![x](https://evil.example/a.png)\n\ny');
		expect(kinds(s, 'image')).toEqual([]);
		expect(kinds(s, 'hide')).toEqual([]);
	});

	it('makes a mention a chip, but not while touched', () => {
		expect(spans('hi @carol\n\nx')).toContainEqual({
			kind: 'mention',
			from: 3,
			to: 9,
			name: 'carol'
		});
		expect(kinds(spans('hi @carol', true, 9), 'mention')).toEqual([]);
		expect(kinds(spans('hi @carol', false, 9), 'mention')).toHaveLength(1);
	});

	it('finds no mention in code or links', () => {
		expect(kinds(spans('`@carol`\n\nx'), 'mention')).toEqual([]);
		expect(kinds(spans('[@carol](https://x.co)\n\nx'), 'mention')).toEqual([]);
	});

	it('tells mentions between, after and inside code and links apart', () => {
		const doc = '`a` @bob [x](https://x.co) **[@eve](https://e.co)** `@zed` @amy\n\nx';
		expect(kinds(spans(doc), 'mention').map((m) => (m as { name: string }).name)).toEqual([
			'bob',
			'amy'
		]);
	});

	it('dims the fences of a code block', () => {
		const s = spans('```\ncode\n```\n\nx');
		for (const at of [0, 4, 9]) expect(s).toContainEqual({ kind: 'line', at, cls: 'codeblock' });
		expect(s).toContainEqual({ kind: 'mark', from: 0, to: 3, cls: 'dim' });
		expect(s).toContainEqual({ kind: 'mark', from: 9, to: 12, cls: 'dim' });
		expect(kinds(s, 'hide')).toEqual([]);
	});

	it('sets table rows in monospace', () => {
		const s = spans('| a | b |\n|---|---|\n| 1 | 2 |\n\nx');
		for (const at of [0, 10, 20]) expect(s).toContainEqual({ kind: 'line', at, cls: 'table' });
		expect(kinds(s, 'hide')).toEqual([]);
	});

	it('colours a bare URL as a link', () => {
		const s = spans('see https://x.co\n\nz');
		expect(s).toContainEqual({ kind: 'mark', from: 4, to: 16, cls: 'url' });
		expect(kinds(s, 'hide')).toEqual([]);
	});

	it('keeps HTML as text, dimming only the tags', () => {
		const doc = '<details>\n<summary>S</summary>\n</details>\n\nx';
		const s = spans(doc);
		const dims = s.filter((x) => x.kind === 'mark' && x.cls === 'dim');
		expect(
			dims.map((d) => doc.slice((d as { from: number }).from, (d as { to: number }).to))
		).toEqual(['<details>', '<summary>', '</summary>', '</details>']);
		expect(kinds(s, 'hide')).toEqual([]);
	});

	it('hides no marks inside table cells', () => {
		const s = spans('| **a** | b |\n|---|---|\n| 1 | 2 |\n\nx');
		expect(kinds(s, 'hide')).toEqual([]);
	});

	it('a caret move keeps the preview only while it stays on the same lines, away from mentions', () => {
		const doc = '**a** one\n**b** two\nhi @carol';
		const at = (pos: number) => st(doc, pos);
		expect(caretMoveKeepsPreview(at(6), at(8), true)).toBe(true); // within line 1
		expect(caretMoveKeepsPreview(at(6), at(12), true)).toBe(false); // to line 2
		expect(caretMoveKeepsPreview(at(22), at(24), true)).toBe(false); // on the mention's line
		expect(caretMoveKeepsPreview(at(6), at(12), false)).toBe(true); // unfocused: no caret lines
	});

	describe('spoilers (the editor language)', () => {
		const sp = (doc: string, focused = true, anchor = doc.length) =>
			previewSpans(
				EditorState.create({
					doc,
					selection: { anchor },
					extensions: new LanguageSupport(forumMarkdown)
				}),
				focused,
				none
			);
		const tinted = (s: PreviewSpan[]) => s.filter((x) => x.kind === 'mark' && x.cls === 'spoiler');

		it('tints a spoiler and hides its marks off the caret line', () => {
			const s = sp('a ||secret|| b\nnext');
			expect(s).toContainEqual({ kind: 'mark', from: 2, to: 12, cls: 'spoiler' });
			expect(s).toContainEqual({ kind: 'hide', from: 2, to: 4 });
			expect(s).toContainEqual({ kind: 'hide', from: 10, to: 12 });
			const onCaret = sp('a ||secret|| b\nnext', true, 5);
			expect(tinted(onCaret)).toHaveLength(1);
			expect(kinds(onCaret, 'hide')).toEqual([]);
		});

		it('agrees with the post view: not in code, not across paragraphs, never empty', () => {
			for (const doc of [
				'`||a||`\n\nx',
				'||a `b|| c`\n\nx',
				'```\n||a||\n```\n\nx',
				'||a\n\nb||\n\nx',
				'||||\n\nx',
				'|| a ||\n\nx',
				'a || b || c\n\nx'
			])
				expect(tinted(sp(doc, false)), doc).toEqual([]);
			expect(tinted(sp('x||y||z ||a\nb||\n\nx', false))).toHaveLength(2);
		});

		it('leaves a formula as typed: no emphasis, escape, spoiler or mention inside it', () => {
			for (const doc of [
				'$a*b*c$ and $x_1 + y_1$\n\nnext',
				'$\\{x\\}$\n\nnext',
				'$|a||b|$ and $$||c||$$\n\nnext',
				'$$\n\\frac{**a**}{b}\n$$\n\nnext',
				'hi $@carol$\n\nnext'
			]) {
				const s = sp(doc, false);
				expect(
					s.filter((x) => x.kind !== 'line'),
					doc
				).toEqual([]);
			}
			// prices are text, so their emphasis still shows
			expect(kinds(sp('$5 and *b* $10\n\nnext', false), 'hide')).toHaveLength(2);
		});
	});

	it('never overlaps replacing spans', () => {
		const s = spans(
			'[![a](pending:p)](https://x) **b** - c\n\nz',
			true,
			undefined,
			undefined,
			() => 'blob:p'
		);
		const r = s.filter(
			(x): x is Extract<PreviewSpan, { from: number }> =>
				x.kind === 'hide' || x.kind === 'bullet' || x.kind === 'rule'
		);
		for (const a of r)
			for (const b of r) if (a !== b) expect(a.from < b.to && b.from < a.to).toBe(false);
	});
});
