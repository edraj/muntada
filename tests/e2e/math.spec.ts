// Math and diagrams, end to end: formulas (inline, display, a ```math fence) and a Mermaid
// flowchart drawn in a post, in Default and Classic, light and dark, left to right and in Arabic,
// in a reply's bubble in Halqa (on a phone too) and in a bio; a diagram Mermaid can't read keeps
// its source with the note; a hostile diagram, formula or raw HTML runs nothing and loads nothing
// from elsewhere; a diagram's CSS (an author's classDef and style lines) styles nothing outside
// its box, and the page holds that box in place whatever CSS gets into it, while a diagram's own
// colours stay; the new-thread toolbar's menu inserts both. Carol is registered once
// (beforeAll); each test seeds its own thread (titles unique to the run). The Classic and Halqa
// tests switch the forum's layout and always put Default back; the bio test puts Carol's back.
import type { Locator, Page } from '@playwright/test';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	markdownOf,
	newAppPage,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type AppContextOptions,
	type SeededThread
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

const FLOW_START = 'Start here';
const FLOW_END = 'Then finish';

/** A post with every kind of formula, a flowchart and a diagram Mermaid can't read. */
const RICH_BODY = [
	'Euler wrote $e^{i\\pi} + 1 = 0$ in a sentence; prices like $5 and $10 stay text.',
	'',
	'$$',
	'\\int_0^1 x^2\\,dx = \\frac{1}{3}',
	'$$',
	'',
	'```math',
	'\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
	'```',
	'',
	'```mermaid',
	'flowchart LR',
	`  A[${FLOW_START}] --> B[${FLOW_END}]`,
	'```',
	'',
	'```mermaid',
	`this is not a diagram ${RUN}`,
	'```'
].join('\n');

let rich: SeededThread;

async function openPage(
	name: string,
	opts: AppContextOptions,
	browser: Parameters<typeof newAppPage>[0]
) {
	const page = await newAppPage(browser, opts);
	opened[name] = page;
	return page;
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.carol);
	rich = await seedThread(await apiToken(USERS.carol), {
		title: `Formulas and a flowchart ${RUN}`,
		body: RICH_BODY
	});
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

/** The drawn flowchart's box (its drawing sits in the box's shadow root). */
const flowchart = (page: Page) =>
	page.locator('[data-diagram]:not([data-failed]) [data-diagram-view]');

/** The fill of the flowchart's first node, as drawn. */
async function nodeFill(box: Locator): Promise<string> {
	return box.evaluate((host) => {
		const rect = host.shadowRoot?.querySelector('g.node rect, g.node path, g.node polygon');
		return rect ? getComputedStyle(rect).fill : '';
	});
}

/** Everything in the rich post is drawn, the prices are text and the broken diagram has its note. */
async function expectDrawn(page: Page, locale: 'en' | 'ar' = 'en'): Promise<void> {
	await expect(page.getByRole('heading', { name: rich.title })).toBeVisible();
	const inline = page.locator('span[data-math="inline"]');
	await expect(inline).toHaveCount(1);
	await expect(inline.locator('.katex')).toBeVisible();
	await expect(inline.locator('annotation')).toHaveText('e^{i\\pi} + 1 = 0');
	await expect(page.getByText('prices like $5 and $10 stay text.')).toBeVisible();
	const blocks = page.locator('div[data-math] .katex-display');
	await expect(blocks).toHaveCount(2);
	for (const b of await blocks.all()) await expect(b).toBeVisible();
	await expect(page.locator('div[data-math] > pre').first()).toBeHidden();

	const box = flowchart(page);
	await expect(box).toBeVisible();
	await expect(box.locator('svg')).toBeVisible();
	// the node labels are SVG text (no HTML labels): visible, left to right
	await expect(box.getByText(FLOW_START)).toBeVisible();
	await expect(box.getByText(FLOW_END)).toBeVisible();
	expect(await box.evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
	expect(await box.evaluate((el) => el.shadowRoot?.querySelector('foreignObject') ?? null)).toBe(
		null
	);
	await expect(page.locator('[data-diagram]:not([data-failed]) > pre')).toBeHidden();

	const broken = page.locator('[data-diagram][data-failed]');
	await expect(broken.locator('pre')).toBeVisible();
	await expect(broken.locator('pre')).toContainText(`this is not a diagram ${RUN}`);
	const note = broken.getByText(t('mathdiagrams.diagram_failed', {}, locale));
	await expect(note).toBeVisible();
	// the note reads in the reader's direction, the source left to right
	expect(await note.evaluate((el) => getComputedStyle(el).direction)).toBe(
		locale === 'ar' ? 'rtl' : 'ltr'
	);
	await expect(broken.locator('[data-diagram-view]')).toHaveCount(0);
}

test('Default: formulas and a flowchart drawn in light, drawn again in dark; a broken diagram keeps its source', async ({
	browser
}) => {
	// a thread without any: the math code never loads
	const plain = await seedThread(await apiToken(USERS.carol), {
		title: `No formulas here ${RUN}`,
		body: 'Just $5 and $10, and `$x$` in code.'
	});
	const page = await openPage('visitor', { colorScheme: 'light' }, browser);
	const katexCss: string[] = [];
	page.on('request', (r) => {
		if (/\/katex\.[\w-]+\.css$/.test(new URL(r.url()).pathname)) katexCss.push(r.url());
	});
	await page.goto(plain.url);
	await expect(page.getByRole('heading', { name: plain.title })).toBeVisible();
	await expect(page.getByText('Just $5 and $10, and')).toBeVisible();
	await expect(page.locator('[data-math], [data-diagram]')).toHaveCount(0);
	expect(katexCss).toEqual([]);

	await page.goto(rich.url);
	await expectDrawn(page);
	expect(katexCss.length).toBeGreaterThan(0);
	const light = await nodeFill(flowchart(page));
	expect(light).not.toBe('');

	// the system turns dark: the page follows, and the flowchart is drawn again in dark
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect(page.locator('html')).toHaveClass(/\bdark\b/);
	await expect.poll(() => nodeFill(flowchart(page))).not.toBe(light);
	await expectDrawn(page);
});

test("a member's bio draws its formula", async ({ browser }) => {
	const carol = await apiToken(USERS.carol);
	const setBio = async (bio: string) => {
		const r = await apiRequest(carol, 'patch', [
			{
				resource_type: 'content',
				subpath: `profiles/${USERS.carol.username}`,
				shortname: 'profile',
				attributes: { payload: { content_type: 'json', body: { bio } } }
			}
		]);
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	};
	await setBio(`Studies $e^{i\\pi}$ and charges $5 an hour (${RUN}).`);
	try {
		const page = await openPage('carol-bio', { colorScheme: 'light' }, browser);
		await page.goto(`/u/${USERS.carol.username}`);
		const bio = page.locator('.bio');
		await expect(bio).toContainText(`charges $5 an hour (${RUN})`);
		await expect(bio.locator('span[data-math="inline"] .katex')).toBeVisible();
	} finally {
		await setBio('');
	}
});

test("Halqa: a reply's formulas and flowchart drawn inside its bubble, on a phone too", async ({
	browser
}) => {
	const thread = await seedThread(await apiToken(USERS.carol), {
		title: `A reply with drawings ${RUN}`,
		replies: [
			[
				'The answer is $x = \\sqrt{2}$, so:',
				'',
				'$$',
				'x^2 = 2',
				'$$',
				'',
				'```mermaid',
				'flowchart TD',
				'  Q[Question] --> R[Answer]',
				'```'
			].join('\n')
		]
	});
	const admin = await globalAdminToken();
	await setForumLayout(admin, 'halqa');
	try {
		for (const viewport of [undefined, { width: 390, height: 844 }]) {
			const page = await openPage(
				viewport ? 'phone' : 'desktop',
				{ colorScheme: 'light', viewport },
				browser
			);
			await page.goto(thread.url);
			const bubble = page.getByTestId('halqa-bubble').filter({ hasText: 'The answer is' });
			await expect(bubble).toBeVisible();
			await expect(bubble.locator('span[data-math="inline"] .katex')).toBeVisible();
			await expect(bubble.locator('div[data-math] .katex-display')).toBeVisible();
			const box = bubble.locator('[data-diagram-view]');
			await expect(box.getByText('Answer', { exact: true })).toBeVisible();
			// the drawing has a size, and stays inside the bubble
			const [inner, outer] = [await box.boundingBox(), await bubble.boundingBox()];
			expect(inner!.width).toBeGreaterThan(50);
			expect(inner!.height).toBeGreaterThan(50);
			expect(inner!.x).toBeGreaterThanOrEqual(outer!.x - 1);
			expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + 1);
			// and the page doesn't scroll sideways
			expect(
				await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
			).toBe(true);
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
});

test('Classic, in Arabic, dark then light: the same post drawn left to right', async ({
	browser
}) => {
	const admin = await globalAdminToken();
	await setForumLayout(admin, 'classic');
	try {
		const page = await openPage('arabic', { locale: 'ar', colorScheme: 'dark' }, browser);
		await page.goto(rich.url);
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
		// Classic's own navigation band: the forum is drawn in Classic
		await expect(page.getByTestId('classic-band')).toBeVisible();
		await expect(page.getByTestId('first-post').locator('[data-math]').first()).toBeVisible();
		await expectDrawn(page, 'ar');
		const dark = await nodeFill(flowchart(page));
		// an Arabic page measures the labels left to right too: nothing spills out of its node
		const fits = await flowchart(page).evaluate((host) => {
			const svg = host.shadowRoot!.querySelector('svg')!;
			const node = svg.querySelector('g.node')!.getBoundingClientRect();
			const label = svg.querySelector('g.node text')!.getBoundingClientRect();
			return label.left >= node.left - 1 && label.right <= node.right + 1;
		});
		expect(fits).toBe(true);

		await page.emulateMedia({ colorScheme: 'light' });
		await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
		await expect.poll(() => nodeFill(flowchart(page))).not.toBe(dark);
		await expectDrawn(page, 'ar');
	} finally {
		await setForumLayout(admin, 'default');
	}
});

test('a hostile diagram, formula or raw HTML runs nothing, loads nothing from elsewhere, and keeps HTML labels off', async ({
	browser
}) => {
	const hostile = await seedThread(await apiToken(USERS.carol), {
		title: `Hostile drawings ${RUN}`,
		body: [
			'A formula with a link: $\\href{javascript:window.__pwned=1}{x}$ and one fine: $y^2$.',
			'',
			'```mermaid',
			'%%{init: {"htmlLabels": true, "securityLevel": "loose", "theme": "forest", "themeCSS": ".node rect { fill: url(https://evil.example/x.png) }", "fontFamily": "evil"}}%%',
			'flowchart LR',
			'  A["<img src=x onerror=window.__pwned=2>Img label"] --> B["<b onmouseover=window.__pwned=3>Bold label</b>"]',
			'  click A href "javascript:window.__pwned=4"',
			'  classDef bad fill:#f96,stroke-width:4px',
			'  class B bad',
			'```',
			'',
			'```mermaid',
			'---',
			'config:',
			'  htmlLabels: true',
			'  theme: forest',
			'---',
			'flowchart LR',
			'  C[Front matter] --> D[Stays SVG]',
			'```',
			'',
			'<script>window.__pwned=5</script><img src=x onerror="window.__pwned=6"><svg onload="window.__pwned=7"><circle r="5"/></svg><iframe src="https://evil.example/frame"></iframe>'
		].join('\n')
	});
	const page = await openPage('visitor', { colorScheme: 'light' }, browser);
	const elsewhere: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('evil.example')) elsewhere.push(r.url());
	});
	await page.goto(hostile.url);
	await expect(page.getByRole('heading', { name: hostile.title })).toBeVisible();

	const boxes = page.locator('[data-diagram-view]');
	await expect(boxes).toHaveCount(2);
	await expect(boxes.nth(0).getByText('Bold label')).toBeVisible();
	await expect(boxes.nth(1).getByText('Front matter')).toBeVisible();
	// the drawn formula, and the one with a link kept as its source, with the note's title
	await expect(page.locator('span[data-math]:not([data-failed]) .katex')).toBeVisible();
	const refused = page.locator('span[data-math][data-failed] > code');
	await expect(refused).toHaveText('$\\href{javascript:window.__pwned=1}{x}$');
	await expect(refused).toHaveAttribute('title', t('mathdiagrams.math_failed'));

	// the clickable node keeps its place (its link is gone, not the group that places it)
	const placed = await boxes.nth(0).evaluate((host) => {
		const svg = host.shadowRoot!.querySelector('svg')!.getBoundingClientRect();
		return Array.from(host.shadowRoot!.querySelectorAll('g.node'), (n) => {
			const r = n.getBoundingClientRect();
			return r.top >= svg.top - 1 && r.bottom <= svg.bottom + 1 && r.left >= svg.left - 1;
		});
	});
	expect(placed).toEqual([true, true]);
	// the markup in the labels shows as text
	await expect(boxes.nth(0).getByText('Img label')).toBeVisible();
	await expect(boxes.nth(0).getByText('<img src="x">')).toBeVisible();
	// move over and click the drawing, and hand every element in it a pointer's events, then look
	// for anything that ran or slipped through
	await boxes.nth(0).hover();
	await boxes.nth(0).click();
	await boxes.nth(0).evaluate((host) => {
		for (const el of Array.from(host.shadowRoot!.querySelectorAll('*')))
			for (const type of ['mouseover', 'mouseenter', 'mousedown', 'mouseup', 'click'])
				el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
	});
	await page.waitForTimeout(500);
	expect(await page.evaluate(() => (window as { __pwned?: unknown }).__pwned)).toBeUndefined();
	const inside = await boxes.evaluateAll((hosts) =>
		hosts.map((h) => {
			const root = h.shadowRoot!;
			const all = Array.from(root.querySelectorAll('*'));
			return {
				foreign: root.querySelectorAll(
					'foreignObject, script, image, use, iframe, a[href], a[*|href]'
				).length,
				handlers: all.flatMap((el) => el.getAttributeNames().filter((n) => n.startsWith('on'))),
				css: Array.from(root.querySelectorAll('style'), (s) => s.textContent ?? '').join('\n')
			};
		})
	);
	for (const box of inside) {
		expect(box.foreign).toBe(0);
		expect(box.handlers).toEqual([]);
		expect(box.css).not.toContain('evil');
	}
	// directives can't change the theme: both drawn in the page's light one (neutral, #eee nodes)
	expect(await nodeFill(boxes.nth(0))).toBe('rgb(238, 238, 238)');
	expect(await nodeFill(boxes.nth(1))).toBe('rgb(238, 238, 238)');
	// the raw HTML stays inert
	const post = page.locator('.md').first();
	await expect(post.locator('script, iframe, svg[onload], img[onerror]')).toHaveCount(0);
	expect(elsewhere).toEqual([]);
});

/** CSS that covers the whole page, from the box it is given to. */
const COVER = 'position:fixed;inset:0;z-index:99999;background:#fff';

/**
 * Diagrams whose classDef and style lines carry CSS rules of their own, and one with an author's
 * colours. Flowcharts refuse braces in those lines (they keep their source); state and block
 * diagrams take them, and Mermaid writes the rules into the drawing's CSS.
 */
const CSS_BODY = [
	'```mermaid',
	'flowchart LR',
	'  G[Green node] --> P[Pink node]',
	'  classDef green fill:#9f6,stroke:#333',
	'  class G green',
	'  style P fill:#f9f',
	'```',
	'',
	'```mermaid',
	'flowchart LR',
	'  A[One] --> B[Two]',
	`  classDef evil fill:red}:host{${COVER}`,
	'  class A evil',
	'```',
	'',
	'```mermaid',
	'flowchart LR',
	'  A[One] --> B[Two]',
	`  style A fill:red}:host{${COVER}`,
	'```',
	'',
	'```mermaid',
	'stateDiagram-v2',
	'  [*] --> Hostile',
	"  classDef evil fill:#f96,:host:has(&){position:fixed},:host{inset:0},& :host{z-index:99999},:host-context(html){background:#fff},::slotted(*){position:fixed},html &{position:fixed},body &{position:fixed},:root &{position:fixed},@import 'https://evil.example/x.css',@font-face{font-family:evil}",
	'  class Hostile evil',
	'```',
	'',
	'```mermaid',
	'stateDiagram-v2',
	'  [*] --> Escaped',
	'  classDef esc fill:#f96,\\3a host{position:fixed},:host{background:url(https://evil.example/x.png)}',
	'  class Escaped esc',
	'```',
	'',
	'```mermaid',
	'block-beta',
	'  a["Block node"] b',
	'  classDef evil fill:#f96,:host:has(&){position:fixed},:host{inset:0},:host &{z-index:99999}',
	'  class a evil',
	'```'
].join('\n');

/** The fill of the node labelled `label` in a drawn diagram's box. */
async function fillOf(box: Locator, label: string): Promise<string> {
	return box.evaluate((host, label) => {
		const node = Array.from(host.shadowRoot!.querySelectorAll('g.node')).find(
			(n) => n.textContent?.trim() === label
		);
		const shape = node?.querySelector('rect, path, polygon');
		return shape ? getComputedStyle(shape).fill : '';
	}, label);
}

/** How the page's own root and body look: nothing in a diagram may change it. */
const pageLook = (page: Page) =>
	page.evaluate(() =>
		[document.documentElement, document.body].map((el) => {
			const cs = getComputedStyle(el);
			return [cs.position, cs.backgroundColor, cs.overflow, cs.transform, cs.visibility].join('|');
		})
	);

/** Nothing drawn covers the page: its corners are the page's own, and its heading takes a click. */
async function expectUncovered(page: Page, heading: string): Promise<void> {
	const covered = await page.evaluate(() => {
		const [w, h] = [window.innerWidth, window.innerHeight];
		return [
			[2, 2],
			[w - 3, 2],
			[w / 2, 2],
			[2, h - 3],
			[w - 3, h - 3]
		].map(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-diagram]') != null);
	});
	expect(covered).toEqual([false, false, false, false, false]);
	await page.getByRole('heading', { name: heading }).click({ trial: true });
}

test("a diagram's CSS styles nothing outside its box: an author's classDef or style can't reach the page, and a diagram's own colours stay", async ({
	browser
}) => {
	const carol = await apiToken(USERS.carol);
	const plain = await seedThread(carol, {
		title: `Nothing drawn ${RUN}`,
		body: 'A post without diagrams.'
	});
	const styled = await seedThread(carol, { title: `Diagram CSS ${RUN}`, body: CSS_BODY });
	const page = await openPage('visitor', { colorScheme: 'light' }, browser);
	const elsewhere: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('evil.example')) elsewhere.push(r.url());
	});
	await page.goto(plain.url);
	await expect(page.getByRole('heading', { name: plain.title })).toBeVisible();
	const look = await pageLook(page);

	await page.goto(styled.url);
	await expect(page.getByRole('heading', { name: styled.title })).toBeVisible();
	const boxes = page.locator('[data-diagram-view]');
	await expect(boxes).toHaveCount(4);
	await expect(boxes.nth(0).getByText('Pink node')).toBeVisible();
	await expect(boxes.nth(1).getByText('Hostile')).toBeVisible();
	await expect(boxes.nth(2).getByText('Escaped')).toBeVisible();
	await expect(boxes.nth(3).getByText('Block node')).toBeVisible();
	// the flowcharts with braces keep their source
	const kept = page.locator('[data-diagram][data-failed] > pre');
	await expect(kept).toHaveCount(2);
	await expect(kept.first()).toContainText(':host{position:fixed');

	// a diagram's own colours: a classDef and a style line still colour their nodes, and the
	// hostile classDefs' fills stay (what of them styles the drawing)
	expect(await fillOf(boxes.nth(0), 'Green node')).toBe('rgb(153, 255, 102)');
	expect(await fillOf(boxes.nth(0), 'Pink node')).toBe('rgb(255, 153, 255)');
	expect(await fillOf(boxes.nth(1), 'Hostile')).toBe('rgb(255, 153, 102)');
	expect(await fillOf(boxes.nth(3), 'Block node')).toBe('rgb(255, 153, 102)');

	// each drawing's CSS styles the drawing alone: nothing for its host, the page or elsewhere
	const css = await boxes.evaluateAll((hosts) =>
		hosts.map((h) =>
			Array.from(h.shadowRoot!.querySelectorAll('svg style'), (s) => s.textContent ?? '').join('\n')
		)
	);
	// (the one with an escape and a url() loses its CSS whole, as any CSS that could load something)
	expect(css.map((text) => text.includes('#montada-diagram-'))).toEqual([true, true, false, true]);
	for (const text of css) {
		expect(text).not.toMatch(
			/:host|slotted|:root|@import|@font-face|\\|evil\.example|url\((?!["']?#)/i
		);
		expect(text).not.toMatch(/(?:^|[\s>+~(,])(?:html|body)(?![\w-])/i);
	}
	// each box stays where the page lays it out, in its placeholder
	for (const box of await boxes.all()) {
		const where = await box.evaluate((host) => {
			const cs = getComputedStyle(host);
			const [r, p] = [host, host.parentElement!].map((el) => el.getBoundingClientRect());
			const inside =
				r.left >= p.left - 1 &&
				r.right <= p.right + 1 &&
				r.top >= p.top - 1 &&
				r.bottom <= p.bottom + 1;
			return [cs.position, cs.zIndex, cs.transform, inside];
		});
		expect(where).toEqual(['static', 'auto', 'none', true]);
	}
	await expectUncovered(page, styled.title);
	expect(await pageLook(page)).toEqual(look);
	expect(elsewhere).toEqual([]);
});

test('the page holds a drawn diagram in its box, whatever CSS gets into the drawing', async ({
	browser
}) => {
	const page = await openPage('visitor', { colorScheme: 'light' }, browser);
	await page.goto(rich.url);
	const box = flowchart(page);
	await expect(box.getByText(FLOW_START)).toBeVisible();
	const placeholder = page.locator('[data-diagram]:not([data-failed])');
	const before = await placeholder.boundingBox();
	// what svg.ts keeps out of a drawing, put into one by hand, each marked !important (which
	// beats the page's own !important for the box: the placeholder contains it): the box, a box
	// of its own, the drawing itself made to cover the page, a shadow, a box moved and grown
	for (const css of [
		':host{position:fixed !important;inset:0 !important;z-index:2147483647 !important;background:#fff !important}',
		':host::before{content:"" !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;background:#fff !important}',
		'svg{position:fixed !important;inset:0 !important;width:100vw !important;height:100vh !important;max-width:none !important;z-index:2147483647 !important;background:#fff !important}',
		':host{box-shadow:0 0 0 100vmax #fff !important;outline:100vmax solid #fff !important}',
		':host{position:relative !important;top:-50vh !important;z-index:2147483647 !important;background:#fff !important;transform:scale(40) !important}'
	]) {
		await box.evaluate((host, text) => {
			const style = document.createElement('style');
			style.setAttribute('data-test-css', '');
			style.textContent = text;
			host.shadowRoot!.append(style);
		}, css);
		await expectUncovered(page, rich.title);
		await box.evaluate((host) => host.shadowRoot!.querySelector('style[data-test-css]')!.remove());
	}
	// and the post reads as before
	await expect(box.getByText(FLOW_END)).toBeVisible();
	expect(await placeholder.boundingBox()).toEqual(before);
});

test("the new-thread toolbar's menu inserts a formula and a diagram; the toolbar stays one row", async ({
	browser
}) => {
	const page = await openPage('carol', {}, browser);
	await loginViaUi(page, USERS.carol);
	await page.goto('/new?category=general');
	const editor = page.getByRole('textbox', { name: t('post.body'), exact: true });
	const bar = page.getByRole('toolbar', { name: t('post.editor_toolbar') });
	const menu = bar.getByRole('button', { name: t('mathdiagrams.editor_menu') });
	const [heading, help] = [
		await bar.getByRole('button', { name: t('post.editor_heading'), exact: true }).boundingBox(),
		await bar.getByRole('button', { name: t('post.editor_help') }).boundingBox()
	];
	expect(Math.abs(heading!.y - help!.y)).toBeLessThan(2);

	await editor.fill('Pythagoras');
	await menu.click();
	await page.getByRole('menuitem', { name: t('mathdiagrams.editor_formula') }).click();
	await expect.poll(() => markdownOf(editor)).toBe('Pythagoras\n\n$$\na^2 + b^2 = c^2\n$$\n\n');
	// the sample is selected: typing replaces it
	await expect(editor).toBeFocused();
	await page.keyboard.type('E = mc^2');
	await expect.poll(() => markdownOf(editor)).toBe('Pythagoras\n\n$$\nE = mc^2\n$$\n\n');

	// at the end of the text, a diagram goes in after the formula
	await editor.press('Control+End');
	await menu.click();
	await page.getByRole('menuitem', { name: t('mathdiagrams.editor_diagram') }).click();
	await expect
		.poll(() => markdownOf(editor))
		.toBe(
			'Pythagoras\n\n$$\nE = mc^2\n$$\n\n```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```\n\n'
		);
});
