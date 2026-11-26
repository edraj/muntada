import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

/** Mermaid can't lay out text under jsdom: the drawing step gets a stand-in (svg.ts is tested apart). */
const mermaid = vi.hoisted(() => ({
	drawDiagram: vi.fn<(source: string, dark: boolean, font: string) => Promise<DocumentFragment>>()
}));
vi.mock('./mermaid', () => mermaid);

import { renderMarkdown } from '$lib/markdown';
import { drawRich } from './draw';
import { richBlocks } from './placeholders';

const LABELS = { mathFailed: 'Formula failed', diagramFailed: 'Diagram failed' };

/** A rendered post on the page, as PostBody shows it. */
function post(md: string): HTMLElement {
	const el = document.createElement('div');
	el.innerHTML = renderMarkdown(md);
	document.body.append(el);
	return el;
}

/** An SVG drawing as the diagram step hands it over. */
function drawing(label: string): DocumentFragment {
	const tpl = document.createElement('template');
	tpl.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg"><text>${label}</text></svg>`;
	return tpl.content;
}

beforeEach(() => {
	document.body.innerHTML = '';
	mermaid.drawDiagram.mockReset();
});

describe('formulas', () => {
	it('draws inline and display math next to their hidden source', async () => {
		const el = post(
			'Area $\\pi r^2$, and\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n```math\n\\frac{a}{b}\n```'
		);
		drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(el.querySelectorAll('.katex')).toHaveLength(3));

		const inline = el.querySelector('span[data-math="inline"]')!;
		expect(inline.querySelector('.katex-display')).toBeNull();
		expect(inline.querySelector('span[hidden]')?.textContent).toBe('$\\pi r^2$');
		const block = el.querySelector('div[data-math="display"]')!;
		expect(block.querySelector(':scope > pre')?.hasAttribute('hidden')).toBe(true);
		expect(block.querySelector('.katex-display annotation')?.textContent).toBe('\\int_0^1 x\\,dx');
		const fence = el.querySelector('div[data-math="fence"]')!;
		expect(fence.querySelector('.katex-display annotation')?.textContent).toBe('\\frac{a}{b}');
		expect(el.querySelector('[data-failed]')).toBeNull();
		// a translation leaves formulas alone: placeholders and drawings are marked
		for (const p of el.querySelectorAll('[data-math]')) {
			expect(p.hasAttribute('data-no-translate')).toBe(true);
			expect(p.querySelector('[data-no-translate] .katex')).not.toBeNull();
		}
	});

	it("keeps a formula KaTeX can't read as its source, with the note", async () => {
		const el = post('Bad $\\frac{1}{$ here\n\n$$\n\\href{javascript:alert(1)}{x}\n$$');
		drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(el.querySelectorAll('[data-failed]')).toHaveLength(2));

		const code = el.querySelector('span[data-math] > code')!;
		expect(code.textContent).toBe('$\\frac{1}{$');
		expect(code.getAttribute('title')).toBe('Formula failed');
		const block = el.querySelector('div[data-math]')!;
		expect(block.querySelector('pre')?.hasAttribute('hidden')).toBe(false);
		expect(block.querySelector('p[data-rich-note]')?.textContent).toBe('Formula failed');
		expect(el.querySelector('.katex')).toBeNull();
		expect(el.innerHTML).not.toMatch(/<a\b/);
	});

	it('draws a formula once, however often the step runs on it', async () => {
		const el = post('$x$');
		drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(el.querySelector('.katex')).not.toBeNull());
		drawRich(el, { ...LABELS, dark: true });
		await new Promise((r) => setTimeout(r, 20));
		expect(el.querySelectorAll('.katex')).toHaveLength(1);
	});
});

describe('diagrams', () => {
	it('draws a diagram in a shadow root and hides its source', async () => {
		mermaid.drawDiagram.mockResolvedValue(drawing('Start here'));
		const el = post('```mermaid\nflowchart LR\n  A[Start here] --> B\n```');
		drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(el.querySelector('[data-diagram-view]')).not.toBeNull());

		expect(mermaid.drawDiagram).toHaveBeenCalledWith(
			'flowchart LR\n  A[Start here] --> B\n',
			false,
			expect.any(String)
		);
		const host = el.querySelector('[data-diagram-view]')!;
		expect(host.shadowRoot?.querySelector('svg text')?.textContent).toBe('Start here');
		expect(el.querySelector('[data-diagram] > pre')?.hasAttribute('hidden')).toBe(true);
	});

	it("keeps a diagram Mermaid can't draw as its source, with the note", async () => {
		mermaid.drawDiagram.mockRejectedValue(new Error('Parse error'));
		const el = post('```mermaid\nflowchart LR\n  A --\n```');
		drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(el.querySelector('[data-failed]')).not.toBeNull());

		expect(el.querySelector('[data-diagram-view]')).toBeNull();
		expect(el.querySelector('[data-diagram] > pre')?.hasAttribute('hidden')).toBe(false);
		expect(el.querySelector('p[data-rich-note]')?.textContent).toBe('Diagram failed');
	});

	it('draws it again in the other scheme, in the same box', async () => {
		mermaid.drawDiagram.mockImplementation(async (_s, dark) => drawing(dark ? 'dark' : 'light'));
		const el = post('```mermaid\nflowchart LR\n  A --> B\n```');
		drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(el.querySelector('[data-diagram-view]')).not.toBeNull());
		const host = el.querySelector('[data-diagram-view]')!;
		expect(host.shadowRoot?.textContent).toContain('light');

		drawRich(el, { ...LABELS, dark: true });
		await vi.waitFor(() => expect(host.shadowRoot?.textContent).toContain('dark'));
		expect(el.querySelectorAll('[data-diagram-view]')).toHaveLength(1);
	});

	it('drops a drawing that arrives after the post moved on', async () => {
		let finish: (f: DocumentFragment) => void = () => {};
		mermaid.drawDiagram.mockReturnValue(new Promise((r) => (finish = r)));
		const el = post('```mermaid\nflowchart LR\n  C --> D\n```');
		const stop = drawRich(el, { ...LABELS, dark: false });
		await vi.waitFor(() => expect(mermaid.drawDiagram).toHaveBeenCalled());
		stop();
		finish(drawing('late'));
		await new Promise((r) => setTimeout(r, 20));
		expect(el.querySelector('[data-diagram-view]')).toBeNull();
		expect(el.querySelector('[data-diagram] > pre')?.hasAttribute('hidden')).toBe(false);
	});
});

describe('richBlocks', () => {
	it('does nothing on a post without formulas or diagrams', () => {
		const el = post('Just $5 and $10, `$x$` in code.');
		expect(richBlocks(el.innerHTML, LABELS)(el)).toBeUndefined();
		expect(mermaid.drawDiagram).not.toHaveBeenCalled();
	});

	it('loads the step and draws the post it is attached to; its cleanup stops a late drawing', async () => {
		const el = post('So $x^2$.');
		const stop = richBlocks(el.innerHTML, LABELS)(el);
		expect(stop).toBeTypeOf('function');
		await vi.waitFor(() => expect(el.querySelector('.katex')).not.toBeNull());

		let finish: (f: DocumentFragment) => void = () => {};
		mermaid.drawDiagram.mockReturnValue(new Promise((r) => (finish = r)));
		const other = post('```mermaid\nflowchart LR\n  E --> F\n```');
		const cleanup = richBlocks(other.innerHTML, LABELS)(other) as () => void;
		await vi.waitFor(() => expect(mermaid.drawDiagram).toHaveBeenCalled());
		cleanup();
		finish(drawing('late'));
		await new Promise((r) => setTimeout(r, 20));
		expect(other.querySelector('[data-diagram-view]')).toBeNull();
	});
});
