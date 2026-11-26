import { describe, expect, it } from 'vitest';
import { diagramNodes } from './svg';
import { cssLoads } from './purify';

/** A drawing as Mermaid makes it: an svg with its scoped style, markers and SVG text labels. */
const MERMAID = `<svg id="montada-diagram-1" width="100%" xmlns="http://www.w3.org/2000/svg" class="flowchart" style="max-width: 200px;" viewBox="0 0 200 100" role="graphics-document document" aria-roledescription="flowchart-v2"><style>#montada-diagram-1{font-family:Inter,sans-serif;fill:#333;}#montada-diagram-1 .node rect{fill:#eee;stroke:#999;}</style><g><marker id="montada-diagram-1_flowchart-v2-pointEnd" viewBox="0 0 10 10" refX="5" refY="5"><path d="M 0 0 L 10 5 L 0 10 z"/></marker><g class="edgePaths"><path d="M10,10L90,10" class="flowchart-link" marker-end="url(#montada-diagram-1_flowchart-v2-pointEnd)"/></g><g class="node default" id="montada-diagram-1-flowchart-A-0" transform="translate(40, 20)"><rect class="basic label-container" x="-30" y="-15" width="60" height="30"/><g class="label" transform="translate(0, 0)"><text><tspan class="text-outer-tspan" x="0" dy="1em">Start here</tspan></text></g></g></g></svg>`;

function nodes(svg: string): Element {
	const frag = diagramNodes(svg, document);
	expect(frag).not.toBeNull();
	const box = document.createElement('div');
	box.append(frag!);
	return box;
}

describe('diagramNodes', () => {
	it("keeps Mermaid's drawing: its scoped style, ids, classes, markers and text labels", () => {
		const box = nodes(MERMAID);
		const svg = box.querySelector('svg')!;
		expect(svg.id).toBe('montada-diagram-1');
		expect(svg.getAttribute('style')).toBe('max-width: 200px;');
		expect(svg.getAttribute('role')).toBe('graphics-document document');
		expect(svg.querySelector('style')?.textContent).toContain('#montada-diagram-1 .node rect');
		expect(svg.querySelector('path.flowchart-link')?.getAttribute('marker-end')).toBe(
			'url(#montada-diagram-1_flowchart-v2-pointEnd)'
		);
		expect(svg.querySelector('tspan')?.textContent).toBe('Start here');
	});

	it.each([
		['script', '<svg><script>alert(1)</script><text>x</text></svg>', /<script/],
		[
			'event handlers',
			'<svg onload="alert(1)"><g onclick="alert(2)"><text>x</text></g></svg>',
			/on(load|click)/
		],
		[
			'foreignObject with HTML',
			'<svg><foreignObject><div><img src=x onerror=alert(1)></div></foreignObject><text>x</text></svg>',
			/foreignobject|<img|onerror/i
		],
		[
			'javascript: links',
			'<svg><a href="javascript:alert(1)"><text>x</text></a></svg>',
			/javascript|href/
		],
		[
			'xlink links',
			'<svg><a xlink:href="https://evil.example/"><text>x</text></a></svg>',
			/evil|href/
		],
		[
			'images',
			'<svg><image href="https://evil.example/x.png"/><text>x</text></svg>',
			/evil|<image/
		],
		['use', '<svg><use href="https://evil.example/s.svg#a"/><text>x</text></svg>', /evil|<use/],
		[
			'feImage',
			'<svg><filter><feImage href="https://evil.example/x.png"/></filter><text>x</text></svg>',
			/evil|feimage/i
		],
		[
			'animate on href',
			'<svg><animate attributeName="href" to="javascript:alert(1)"/><text>x</text></svg>',
			/animate|javascript/
		],
		[
			'external gradient',
			'<svg><linearGradient href="https://evil.example/g.svg#g"/><text>x</text></svg>',
			/evil/
		],
		[
			'url() to another site in an attribute',
			'<svg><rect fill="url(https://evil.example/p.svg#p)" style="cursor:url(https://evil.example/c.png),auto"/><text>x</text></svg>',
			/evil/
		]
	])('drops %s', (_name, svg, gone) => {
		const box = nodes(svg);
		expect(box.innerHTML).not.toMatch(gone);
		expect(box.querySelector('text')?.textContent).toBe('x');
	});

	it.each([
		'#d .node rect{fill:url(https://evil.example/p.png)}',
		'#d{background:image-set("https://evil.example/p.png" 1x)}',
		'@import url(https://evil.example/s.css);',
		'#d{mask:u\\72l(https://evil.example/m.png)}'
	])('drops a <style> whose CSS loads something: %s', (css) => {
		const box = nodes(`<svg id="d"><style>${css}</style><text>x</text></svg>`);
		expect(box.querySelector('style')).toBeNull();
		expect(box.innerHTML).not.toContain('evil');
	});

	// Mermaid copies an author's classDef and style lines into the drawing's CSS: whatever rules
	// they carry must not style anything but the drawing (draw.ts shows it in a shadow root, where
	// `:host` is the box on the page)
	const ID = 'montada-diagram-1';
	const drawn = (css: string) =>
		nodes(
			`<svg id="${ID}"><style>#${ID} .node rect{fill:#eee}${css}</style><g class="node"><rect/><text>x</text></g></svg>`
		).querySelector('style')?.textContent ?? null;

	it.each([
		[':host', ':host{position:fixed;inset:0;z-index:99999;background:#fff}'],
		[':host()', ':host(.x){position:fixed}'],
		[':host-context()', ':host-context(html){position:fixed}'],
		['::slotted()', '::slotted(*){position:fixed}'],
		['::part()', '::part(x){position:fixed}'],
		[':root', ':root{--x:1}'],
		['html', 'html{position:fixed}'],
		['body', 'body{position:fixed}'],
		['html inside the drawing', `#${ID} html{position:fixed}`],
		[':host after the id', `#${ID} :host{position:fixed}`],
		[':host:has() after the id', `#${ID} :host:has(#${ID} .node){position:fixed}`],
		[':scope', `#${ID} :scope{position:fixed}`],
		['a selector without the id', '.node rect{position:fixed}'],
		["another drawing's id", `#${ID}2 .node rect{position:fixed}`],
		['the id as a prefix of another name', `#${ID}x{position:fixed}`],
		['a sibling of the drawing', `#${ID} ~ *{position:fixed}`],
		['the next sibling of the drawing', `#${ID}+*{position:fixed}`],
		['a sibling after an attribute', `#${ID}[data-x="("] ~ *{position:fixed}`],
		['one bad selector in a list', `#${ID} .a, :host{position:fixed}`],
		['a nested rule', `#${ID} .a{fill:#eee; & :host{position:fixed}}`],
		['@font-face', '@font-face{font-family:x;src:local(Arial)}'],
		['@property', "@property --x{syntax:'*';inherits:false}"],
		['@layer', `@layer x{#${ID} .a{position:fixed}}`],
		['@scope', '@scope (:host){:scope{position:fixed}}'],
		['@supports', `@supports (display:grid){#${ID} .a{position:fixed}}`],
		['@container', `@container (min-width:1px){#${ID} .a{position:fixed}}`],
		['a :host rule in @media', '@media screen{:host{position:fixed}}']
	])('keeps only the rules scoped to the drawing: drops %s', (_name, css) => {
		const kept = drawn(css);
		expect(kept).toContain(`#${ID} .node rect`);
		expect(kept).not.toMatch(/position|host|slotted|part|root|scope|html|body|--x|@/);
	});

	it.each([
		['an escape in a selector', `#${ID} \\3a host{position:fixed}`],
		['@import', '@import url(https://evil.example/s.css);']
	])('drops the whole style for %s', (_name, css) => {
		expect(drawn(css)).toBeNull();
	});

	it("keeps Mermaid's own CSS: the drawing's font, an author's classDef, edge animations, reduced motion", () => {
		const kept = drawn(
			[
				`#${ID}{font-family:Inter,sans-serif;font-size:16px;fill:#333}`,
				`#${ID} .green rect,#${ID} .green polygon{fill:#9f6 !important;stroke:#333 !important}`,
				`#${ID}>g{opacity:1}`,
				`#${ID} .a ~ .b{opacity:1}`,
				`#${ID} [data-look="neo"].node rect{stroke:url(#${ID}-gradient)}`,
				'@keyframes dash{to{stroke-dashoffset:0}}',
				`#${ID} .edge-animation-slow{animation:dash 50s linear infinite}`,
				`@media (prefers-reduced-motion: reduce){#${ID} .edge-step-dot{display:none}}`
			].join('')
		);
		// (the browser writes the rules back in its own words: #9f6 as rgb(…), `>` spaced)
		expect(kept).toMatch(/fill: (#9f6|rgb\(153, 255, 102\)) !important/);
		for (const part of [
			`#${ID} .node rect`,
			'font-family',
			`#${ID} .green rect`,
			`#${ID} .green polygon`,
			`#${ID} > g`,
			`#${ID} .a ~ .b`,
			`#${ID}-gradient`,
			'@keyframes dash',
			'animation',
			'prefers-reduced-motion',
			`#${ID} .edge-step-dot`
		])
			expect(kept, part).toContain(part);
	});

	it('drops every style of a drawing without a plain id', () => {
		for (const svg of [
			'<svg><style>svg .node{fill:#eee}</style><text>x</text></svg>',
			'<svg id="a b"><style>#a .node{fill:#eee}</style><text>x</text></svg>'
		]) {
			const box = nodes(svg);
			expect(box.querySelector('style')).toBeNull();
			expect(box.querySelector('text')?.textContent).toBe('x');
		}
	});

	it("keeps a clickable node's <a> (it places the node) but never its address", () => {
		const box = nodes(
			'<svg><a href="#frag" xlink:href="https://evil.example/" transform="translate(40, 20)"><g class="node"><text>x</text></g></a></svg>'
		);
		const a = box.querySelector('a')!;
		expect(a.getAttribute('transform')).toBe('translate(40, 20)');
		expect(a.getAttributeNames().filter((n) => /href/.test(n))).toEqual([]);
	});

	it('keeps url(#…) references inside the drawing', () => {
		expect(cssLoads('fill:url(#grad)')).toBe(false);
		expect(cssLoads("fill:url('#grad')")).toBe(false);
		expect(cssLoads('fill:url(https://evil/x)')).toBe(true);
	});

	it('gives nothing when what is left is not one SVG drawing', () => {
		expect(diagramNodes('<div>not a drawing</div>', document)).toBeNull();
		expect(diagramNodes('<script>alert(1)</script>', document)).toBeNull();
		expect(diagramNodes('', document)).toBeNull();
	});
});
