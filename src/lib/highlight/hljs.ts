/**
 * The code highlighter, loaded on demand (loader.svelte.ts) the first time a rendered post has a
 * fenced block in a known language: highlight.js core with the languages of languages.ts.
 */
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dart from 'highlight.js/lib/languages/dart';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const LANGUAGES = {
	bash,
	c,
	cpp,
	csharp,
	css,
	dart,
	diff,
	go,
	java,
	javascript,
	json,
	kotlin,
	markdown,
	php,
	python,
	rust,
	shell,
	sql,
	typescript,
	xml,
	yaml
};
for (const [name, lang] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, lang);

/** Whether highlight.js knows `name` (a test checks languages.ts against it). */
export const knows = (name: string): boolean => !!hljs.getLanguage(name);

/** A highlight.js token class: `hljs-keyword`, `hljs-title`, `hljs-built_in`… */
const TOKEN = /^hljs-[a-z0-9_-]+$/;

/**
 * highlight.js's HTML rebuilt in `doc` from text and `<span class="hljs-…">` only: other class
 * names (`function_`, `language-css`) are dropped, a span left without one and any other element
 * give just their text, attributes other than the class never come along. Parsed in a
 * `<template>`, whose content is inert.
 */
export function tokenNodes(html: string, doc: Document): DocumentFragment {
	const tpl = doc.createElement('template');
	tpl.innerHTML = html;
	const out = doc.createDocumentFragment();
	const copy = (from: Node, to: Node) => {
		for (const n of Array.from(from.childNodes)) {
			if (n.nodeType === 3) {
				to.appendChild(doc.createTextNode(n.nodeValue ?? ''));
			} else if (n.nodeType === 1) {
				const el = n as Element;
				const classes =
					el.tagName === 'SPAN'
						? (el.getAttribute('class') ?? '').split(/\s+/).filter((k) => TOKEN.test(k))
						: [];
				if (classes.length === 0) {
					copy(el, to);
					continue;
				}
				const span = doc.createElement('span');
				span.setAttribute('class', classes.join(' '));
				copy(el, span);
				to.appendChild(span);
			}
		}
	};
	copy(tpl.content, out);
	return out;
}

/**
 * Colours a sanitized `<code>` in place: its text through highlight.js (`language`: a name of
 * languages.ts), the result as token spans. Left plain if highlight.js fails or the spans would
 * not read exactly as the text did.
 */
export function colour(code: Element, language: string): void {
	const text = code.textContent ?? '';
	let html: string;
	try {
		html = hljs.highlight(text, { language, ignoreIllegals: true }).value;
	} catch {
		return;
	}
	const nodes = tokenNodes(html, code.ownerDocument);
	if (nodes.textContent !== text) return;
	code.replaceChildren(nodes);
}
