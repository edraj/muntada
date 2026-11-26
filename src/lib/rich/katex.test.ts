import { describe, expect, it } from 'vitest';
import { mathNodes } from './katex';

const html = (f: DocumentFragment) => {
	const d = document.createElement('div');
	d.append(f);
	return d;
};

describe('mathNodes', () => {
	it("draws KaTeX's HTML, MathML for screen readers and the SVG of stretchy symbols", () => {
		const out = html(mathNodes('\\frac{a}{b} + \\sqrt{x} \\color{red}{y}', false, document));
		expect(out.querySelector('.katex > .katex-mathml > math > semantics > annotation')).not.toBe(
			null
		);
		expect(out.querySelector('.katex-html[aria-hidden="true"] .katex-base')).not.toBeNull();
		expect(out.querySelector('.katex-html svg > path')).not.toBeNull();
		// the sizes and colours KaTeX's stylesheet needs stay
		expect(out.querySelector('.katex-strut')?.getAttribute('style')).toMatch(/height:/);
		expect(out.innerHTML).toContain('color:red');
	});

	it('draws display math as a block', () => {
		expect(html(mathNodes('\\sum_{i=1}^n i', true, document)).firstElementChild?.className).toBe(
			'katex-display'
		);
	});

	it('throws on TeX it cannot read', () => {
		expect(() => mathNodes('\\frac{', false, document)).toThrow();
		expect(() => mathNodes('\\notacommand', false, document)).toThrow();
	});

	it.each([
		'\\href{javascript:alert(1)}{x}',
		'\\url{https://evil.example/}',
		'\\includegraphics{https://evil.example/x.png}',
		'\\htmlClass{fixed inset-0}{x}',
		'\\htmlStyle{position:fixed}{x}',
		'\\htmlId{config}{x}',
		'\\htmlData{x=1}{x}'
	])('refuses %s (trust is off): no link, class, style or id of the author', (tex) => {
		expect(() => mathNodes(tex, false, document)).toThrow();
	});

	it('caps sizes an author writes, and refuses a formula moved far out of its line', () => {
		const out = html(mathNodes('\\rule{1000em}{1000em}', false, document));
		const sizes = Array.from(out.querySelectorAll('.katex-html [style]')).flatMap((el) =>
			Array.from((el.getAttribute('style') ?? '').matchAll(/(-?[\d.]+)em/g), (m) => Number(m[1]))
		);
		expect(sizes.length).toBeGreaterThan(0);
		expect(Math.max(...sizes)).toBeLessThanOrEqual(20);
		expect(() => mathNodes('\\raisebox{-1000em}{x}', false, document)).toThrow();
	});

	it('defines no macro for the next formula', () => {
		mathNodes('\\gdef\\foo{1} \\foo', false, document);
		expect(() => mathNodes('\\foo', false, document)).toThrow();
	});
});
