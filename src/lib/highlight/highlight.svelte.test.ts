import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import { renderMarkdown } from '$lib/markdown';
import { colour, knows, tokenNodes } from './hljs';
import { CODE_LANGUAGES, codeLanguage } from './languages';
import { highlighterSettled } from './loader.svelte';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

/** Every element under `root`: a span with hljs-* classes only, nothing else. */
function onlyTokenSpans(root: Element | DocumentFragment): void {
	for (const el of root.querySelectorAll('*')) {
		expect(el.tagName).toBe('SPAN');
		expect([...el.attributes].map((a) => a.name)).toEqual(['class']);
		for (const k of el.classList) expect(k).toMatch(/^hljs-[a-z0-9_-]+$/);
	}
}

// First in the file: the highlighter is module state, loaded by the first post that needs it.
describe('a post with a coloured block', () => {
	it('renders plain while the highlighter loads, then again coloured, and caches that', async () => {
		const md = '```TS\nconst a: number = 1; // one\n```';
		let html = '';
		const stop = $effect.root(() => {
			$effect(() => {
				html = renderMarkdown(md);
			});
		});
		flushSync();
		expect(html).toContain('<code data-lang="TS">');
		expect(html).not.toContain('hljs-');

		await highlighterSettled();
		flushSync();
		const code = parse(html).querySelector('pre > code[data-lang="TS"]')!;
		expect(code.innerHTML).toContain('<span class="hljs-keyword">const</span>');
		expect(code.innerHTML).toContain('<span class="hljs-comment">// one</span>');
		expect(code.textContent).toBe('const a: number = 1; // one\n');
		onlyTokenSpans(code);

		const spy = vi.spyOn(marked, 'parse');
		expect(renderMarkdown(md)).toBe(html);
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
		stop();
	});

	it('keeps author markup in code as text: no element of theirs survives', () => {
		const src =
			'<img src=x onerror=alert(1)><span class="fixed inset-0" style="color:red">x</span>' +
			'<script>alert(1)</script><style>*{}</style>';
		const code = parse(renderMarkdown('```html\n' + src + '\n```')).querySelector('pre > code')!;
		expect(code.querySelector('span')).not.toBeNull();
		onlyTokenSpans(code);
		expect(code.textContent).toBe(src + '\n');
	});

	it('leaves a block in another language, or none, plain', () => {
		for (const md of ['```brainfuck\nconst x\n```', '```\nconst x\n```']) {
			expect(renderMarkdown(md)).not.toContain('hljs-');
		}
	});
});

describe('tokenNodes', () => {
	it('keeps text and hljs-* classes on spans, nothing else', () => {
		const frag = tokenNodes(
			'<span class="hljs-title function_ fixed">f</span>' +
				'<span class="language-css"><span class="hljs-attribute">color</span>:red</span>' +
				'<span class="inset-0">a</span><b class="hljs-keyword">b</b>' +
				'<span class="hljs-string" style="position:fixed" data-x="1" id="y" onclick="z()">c</span>' +
				'<img src=x onerror=alert(1)><a href="https://evil">d</a><template><i>e</i></template>' +
				'<svg><a href="javascript:alert(1)">g</a></svg><!-- h -->',
			document
		);
		onlyTokenSpans(frag);
		const host = document.createElement('code');
		host.append(frag);
		expect(host.innerHTML).toBe(
			'<span class="hljs-title">f</span><span class="hljs-attribute">color</span>:red' +
				'ab<span class="hljs-string">c</span>dg'
		);
	});
});

describe('colour', () => {
	it('colours a code element in place, reading the same', () => {
		const code = document.createElement('code');
		code.textContent = 'def f(x):\n    return "<b>" if x else None\n';
		colour(code, 'python');
		expect(code.querySelector('.hljs-keyword')?.textContent).toBe('def');
		expect(code.textContent).toBe('def f(x):\n    return "<b>" if x else None\n');
		onlyTokenSpans(code);
	});
});

describe('languages', () => {
	it('names only languages the highlighter registers', () => {
		for (const name of CODE_LANGUAGES) expect(knows(name), name).toBe(true);
	});
	it('resolves the names authors write, in any case', () => {
		expect(codeLanguage('js')).toBe('javascript');
		expect(codeLanguage('TSX')).toBe('typescript');
		expect(codeLanguage('shell')).toBe('bash');
		expect(codeLanguage('html')).toBe('xml');
		expect(codeLanguage('c#')).toBe('csharp');
		expect(codeLanguage('brainfuck')).toBe(null);
		expect(codeLanguage('')).toBe(null);
		expect(codeLanguage(null)).toBe(null);
		// not an object key of the table's prototype
		expect(codeLanguage('constructor')).toBe(null);
	});
});
