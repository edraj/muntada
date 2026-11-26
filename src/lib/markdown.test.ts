import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { marked } from 'marked';

const h = vi.hoisted(() => ({ signedIn: false }));
vi.mock('$lib/dmart/client', () => ({ hasToken: () => h.signedIn }));

import { loadConfig } from './config';
import {
	renderMarkdown,
	renderSignature,
	renderAnnouncement,
	extractMentions,
	excerpt,
	mentionParts,
	mediaSrc
} from './markdown';
import { SPOILER_LABEL_ID, SPOILER_MASK } from './spoilers';

describe('renderMarkdown (hostile input)', () => {
	it('strips script tags', () => {
		expect(renderMarkdown('<script>alert(1)</script>')).not.toContain('<script');
	});
	it('neutralizes javascript: links', () => {
		const out = renderMarkdown('[x](javascript:alert(1))');
		expect(out).not.toContain('javascript:');
	});
	it('neutralizes obfuscated javascript: links and raw anchors', () => {
		expect(renderMarkdown('<a href="JaVaScRiPt:alert(1)">x</a>')).not.toMatch(/javascript:/i);
		expect(renderMarkdown('<a href="data:text/html,<script>1</script>">x</a>')).not.toContain(
			'data:'
		);
		expect(renderMarkdown('<a href="vbscript:x">x</a>')).not.toMatch(/script:/i);
	});
	it('strips event handlers', () => {
		expect(renderMarkdown('<img src=x onerror=alert(1)>')).not.toContain('onerror');
		expect(renderMarkdown('<p onclick="x()">a</p>')).not.toContain('onclick');
	});
	it('strips iframes, style and forms', () => {
		const out = renderMarkdown(
			'<iframe src="http://evil"></iframe><style>*{}</style><form action="x"><input></form>'
		);
		expect(out).not.toMatch(/<(iframe|style|form|input)/);
	});
	it('adds rel and target to links', () => {
		const out = renderMarkdown('[a](https://example.com)');
		expect(out).toContain('rel="nofollow noopener noreferrer"');
		expect(out).toContain('target="_blank"');
		expect(out).toContain('href="https://example.com"');
	});
	it('keeps safe hrefs and forces rel on raw anchors', () => {
		expect(renderMarkdown('[m](mailto:a@b.co)')).toContain('mailto:a@b.co');
		expect(renderMarkdown('[r](/t/x)')).toContain('href="/t/x"');
		expect(renderMarkdown('[h](#top)')).toContain('href="#top"');
		const raw = renderMarkdown('<a href="https://e.com" rel="opener" target="_self">x</a>');
		expect(raw).toContain('rel="nofollow noopener noreferrer"');
		expect(raw).toContain('target="_blank"');
	});
	it('renders GFM and line breaks', () => {
		expect(renderMarkdown('**b**')).toContain('<strong>b</strong>');
		expect(renderMarkdown('a\nb')).toContain('<br');
	});
});

describe('third-party media', () => {
	beforeAll(async () => {
		await loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl: 'http://dm.test:8383', space: 's' })
		})) as unknown as typeof fetch);
	});
	it('replaces remote images with a link', () => {
		const out = renderMarkdown('![x](https://evil/p.png)');
		expect(out).not.toContain('<img');
		expect(out).not.toMatch(/src=/);
		expect(out).toContain('href="https://evil/p.png"');
		expect(out).toContain('>x</a>');
	});
	it('keeps dmart-origin and relative images', () => {
		expect(renderMarkdown('![a](http://dm.test:8383/public/payload/media/s/c/a.png)')).toContain(
			'<img src="http://dm.test:8383/public/payload/media/s/c/a.png"'
		);
		expect(renderMarkdown('![a](/img/a.png)')).toContain('<img src="/img/a.png"');
	});
	it('loads post images lazily and decodes them off the main thread', () => {
		const html = renderMarkdown('![a](/img/lazy.png)');
		expect(html).toContain('loading="lazy"');
		expect(html).toContain('decoding="async"');
		expect(renderMarkdown('<video src="/v/a.mp4"></video>')).toContain('preload="metadata"');
	});
	it('renders the same markdown once while the viewer and dmart stay the same', () => {
		const parse = vi.spyOn(marked, 'parse');
		const md = '**memo** test ' + Math.random();
		const first = renderMarkdown(md);
		expect(renderMarkdown(md)).toBe(first);
		expect(parse).toHaveBeenCalledTimes(1);
		h.signedIn = !h.signedIn; // the payload scope changes with the session
		renderMarkdown(md);
		expect(parse).toHaveBeenCalledTimes(2);
		h.signedIn = !h.signedIn;
		parse.mockRestore();
	});
	it('blocks protocol-relative urls, srcset, video poster/src and audio', () => {
		expect(renderMarkdown('![x](//evil/x.png)')).not.toContain('<img');
		expect(renderMarkdown('<img src="/a.png" srcset="//evil/x 2x">')).not.toContain('evil/x 2x');
		const v = renderMarkdown(
			'<video poster="https://evil/p.png" src="https://evil/v.mp4"></video>'
		);
		expect(v).not.toContain('evil');
		const a = renderMarkdown('<audio src="//evil/a.mp3"><source src="http://evil/a.ogg"></audio>');
		expect(a).not.toContain('evil');
	});
});

describe('dmart media in the viewer scope', () => {
	const DM = 'http://dm.test:8383';
	const managed = `${DM}/managed/payload/media/s/c/pub/general/t1/m1.png?v=abc`;
	const pub = `${DM}/public/payload/media/s/c/pub/general/t1/m1.png?v=abc`;

	beforeAll(async () => {
		await loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl: DM, space: 's' })
		})) as unknown as typeof fetch);
	});
	beforeEach(() => {
		h.signedIn = false;
	});

	it('renders a stored managed URL as public when signed out and managed when signed in', () => {
		expect(renderMarkdown(`![a](${managed})`)).toContain(`<img src="${pub}"`);
		h.signedIn = true;
		expect(renderMarkdown(`![a](${managed})`)).toContain(`<img src="${managed}"`);
	});

	it('renders a stored public URL as managed when signed in', () => {
		h.signedIn = true;
		expect(renderMarkdown(`![a](${pub})`)).toContain(`<img src="${managed}"`);
	});

	it('rewrites srcset, poster, video src and payload links the same way', () => {
		const html = renderMarkdown(
			`<img src="${managed}" srcset="${managed} 2x">` +
				`<video poster="${managed}" src="${managed}"></video> [file](${managed})`
		);
		expect(html).not.toContain('/managed/');
		expect(html).toContain(`srcset="${pub} 2x"`);
		expect(html).toContain(`poster="${pub}"`);
		expect(html).toContain(`href="${pub}"`);
	});

	it('leaves non-dmart and non-payload URLs alone, still subject to the allowlist', () => {
		h.signedIn = true;
		const other = renderMarkdown('![x](https://evil/public/payload/media/s/x.png)');
		expect(other).not.toContain('<img');
		expect(other).toContain('href="https://evil/public/payload/media/s/x.png"');
		expect(renderMarkdown(`![e](${DM}/public/entry/media/s/x.png)`)).toContain(
			`<img src="${DM}/public/entry/media/s/x.png"`
		);
		expect(renderMarkdown(`[l](${DM}/public/payload-ish/x)`)).toContain(
			`href="${DM}/public/payload-ish/x"`
		);
	});
});

describe('dmart under a base path (reverse proxy at /api, spec §6)', () => {
	const setUrl = (dmartUrl: string) =>
		loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl, space: 's' })
		})) as unknown as typeof fetch);
	const tail = 'payload/media/s/c/pub/general/t1/m1.png?v=abc';

	beforeEach(() => {
		h.signedIn = false;
	});

	it.each(['https://f.test/api', 'https://f.test/api/', 'https://f.test/api//'])(
		'rewrites a stored managed URL to public for anonymous readers (dmartUrl %s)',
		async (dmartUrl) => {
			await setUrl(dmartUrl);
			const managed = `https://f.test/api/managed/${tail}`;
			const pub = `https://f.test/api/public/${tail}`;
			expect(renderMarkdown(`![a](${managed})`)).toContain(`<img src="${pub}"`);
			h.signedIn = true;
			expect(renderMarkdown(`![a](${pub})`)).toContain(`<img src="${managed}"`);
			expect(renderMarkdown(`[f](${pub})`)).toContain(`href="${managed}"`);
		}
	);

	it('leaves payload-looking paths outside the base path alone', async () => {
		await setUrl('https://f.test/api');
		// same origin, but not under /api: not a dmart payload URL
		const outside = `https://f.test/managed/${tail}`;
		expect(renderMarkdown(`![a](${outside})`)).toContain(`<img src="${outside}"`);
		const sibling = `https://f.test/apix/managed/${tail}`;
		expect(renderMarkdown(`![a](${sibling})`)).toContain(`<img src="${sibling}"`);
		// /api/managed/ deeper than the payload route is not a payload URL either
		const entry = `https://f.test/api/managed/entry/media/s/x.png`;
		expect(renderMarkdown(`![a](${entry})`)).toContain(`<img src="${entry}"`);
	});

	it('rewrites only the scope segment after the base path', async () => {
		await setUrl('https://f.test/managed');
		// a base path that itself reads "managed" must survive the rewrite
		const managed = `https://f.test/managed/managed/${tail}`;
		expect(renderMarkdown(`![a](${managed})`)).toContain(
			`<img src="https://f.test/managed/public/${tail}"`
		);
	});

	it('works with a same-origin relative dmartUrl (/api)', async () => {
		await setUrl('/api');
		const origin = location.origin;
		const managed = `${origin}/api/managed/${tail}`;
		expect(renderMarkdown(`![a](${managed})`)).toContain(`<img src="${origin}/api/public/${tail}"`);
		expect(renderMarkdown(`![a](/api/managed/${tail})`)).toContain(
			`<img src="/api/public/${tail}"`
		);
	});

	it('still rewrites at the origin root (no base path)', async () => {
		await setUrl('https://f.test');
		expect(renderMarkdown(`![a](https://f.test/managed/${tail})`)).toContain(
			`<img src="https://f.test/public/${tail}"`
		);
	});
});

describe('inline svg and mathml', () => {
	it.each([
		'<svg><image href="https://evil/x.png"/></svg>',
		'<svg><image xlink:href="https://evil/x.png"/></svg>',
		'<math><mi xlink:href="https://evil/x"></mi></math>'
	])('drops %s', (md) => {
		const out = renderMarkdown(md);
		expect(out).not.toContain('evil');
		expect(out).not.toMatch(/<(svg|image|math)/i);
	});
});

describe('background attribute', () => {
	it('drops table background urls', () => {
		const out = renderMarkdown(
			'<table><tr><td background="https://evil/x.png">x</td></tr></table>'
		);
		expect(out).not.toContain('evil');
		expect(out).not.toContain('background=');
	});
});

describe('page overlays and autoplay (class, id, autoplay)', () => {
	// The app's Tailwind build ships fixed/inset-0/z-50/bg-*, so a kept class is a full-page
	// overlay (a fake sign-in banner, or an invisible link over everything) for every viewer.
	it('drops class and id from raw HTML, so a post cannot overlay the page', () => {
		const out = renderMarkdown(
			'<div class="fixed inset-0 z-50 bg-background" id="app">' +
				'<a href="https://evil/login" class="fixed inset-0">Session expired — sign in</a></div>'
		);
		expect(out).not.toMatch(/\sclass=/);
		expect(out).not.toMatch(/\sid=/);
		expect(out).not.toContain('inset-0');
		// the text and the (rel-forced) link survive, inert
		expect(out).toContain('Session expired');
		expect(out).toContain('rel="nofollow noopener noreferrer"');
	});

	it('drops class and id on every element kind, including images and spans', () => {
		for (const html of [
			'<span class="sr-only" id="x">a</span>',
			'<img src="/a.png" class="fixed inset-0" id="logo">',
			'<p class="hidden">b</p>',
			'<h2 id="main-content">c</h2>'
		]) {
			const out = renderMarkdown(html);
			expect(out, html).not.toMatch(/\s(class|id)=/);
		}
	});

	it('drops autoplay from audio and video', () => {
		const out = renderMarkdown(
			'<video autoplay src="/v.mp4"></video><audio autoplay="autoplay" src="/a.mp3"></audio>'
		);
		expect(out).not.toContain('autoplay');
	});

	// An open, non-modal <dialog> is absolutely positioned with an opaque background: it covers
	// the posts and the reply form below the author's post, for every viewer.
	it('drops <dialog> (open or not), keeping its text inert', () => {
		for (const html of [
			'<dialog open><a href="https://evil/login">Session expired — sign in</a></dialog>',
			'<dialog>hidden</dialog>',
			'<p>a <DIALOG OPEN="">b</DIALOG></p>'
		]) {
			const out = renderMarkdown(html);
			expect(out, html).not.toMatch(/<dialog/i);
			expect(out, html).not.toMatch(/\sopen=/i);
		}
		expect(renderMarkdown('<dialog open>Session expired</dialog>')).toContain('Session expired');
	});

	// window.<name> resolves to an element with that name: a post must not define app globals.
	it('drops the name attribute everywhere (no DOM clobbering of globals)', () => {
		for (const html of [
			'<img name="cfg" src="/a.png">',
			'<a name="config" href="/x">x</a>',
			'<img name="getElementById" src="/a.png">',
			'<map name="m"><area name="n" href="/y"></map>'
		]) {
			const out = renderMarkdown(html);
			expect(out, html).not.toMatch(/\sname=/i);
		}
	});
});

describe('@mentions link to profiles', () => {
	const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
	const mentions = (html: string) =>
		[...doc(html).querySelectorAll('a[data-mention]')].map((a) => ({
			user: a.getAttribute('data-mention'),
			href: a.getAttribute('href'),
			text: a.textContent,
			target: a.getAttribute('target')
		}));

	it('links @bob to /u/bob with data-mention, opening in the app', () => {
		const out = renderMarkdown('hi @bob, welcome');
		expect(mentions(out)).toEqual([{ user: 'bob', href: '/u/bob', text: '@bob', target: null }]);
		expect(doc(out).body.textContent?.trim()).toBe('hi @bob, welcome');
	});

	it('isolates the mention, so `@name` reads as one unit in either direction', () => {
		const a = doc(renderMarkdown('شكرًا @bob')).querySelector('a[data-mention]');
		expect(a?.getAttribute('dir')).toBe('auto');
	});

	it('links an Arabic username, percent-encoded in the address', () => {
		const out = renderMarkdown('شكرًا @سعيد_1 على الرد');
		expect(mentions(out)).toEqual([
			{
				user: 'سعيد_1',
				href: `/u/${encodeURIComponent('سعيد_1')}`,
				text: '@سعيد_1',
				target: null
			}
		]);
	});

	it('links every mention, in headings, lists and quotes too', () => {
		const out = renderMarkdown('# To @a\n\n- @b\n\n> @c and @a');
		expect(mentions(out).map((m) => m.user)).toEqual(['a', 'b', 'c', 'a']);
	});

	it('leaves inline code, code blocks and existing links alone', () => {
		const out = renderMarkdown(
			'`@inline` and\n\n```\n@fenced\n```\n\n[ask @linked](https://example.com) <a href="/x">@raw</a>'
		);
		expect(mentions(out)).toEqual([]);
		expect(out).toContain('<code>@inline</code>');
		expect(out).toContain('@fenced');
		expect(out).toContain('>ask @linked</a>');
		expect(out).toContain('>@raw</a>');
	});

	it('does not treat an email address as a mention', () => {
		const out = renderMarkdown('write to name@example.com or name@bob');
		expect(mentions(out)).toEqual([]);
		expect(out).toContain('name@example.com');
	});

	it('skips @@x and stops at punctuation', () => {
		expect(mentions(renderMarkdown('@@x'))).toEqual([]);
		const out = renderMarkdown("thanks @bob. And @carol's idea, (@dave)!");
		expect(mentions(out).map((m) => [m.user, m.text])).toEqual([
			['bob', '@bob'],
			['carol', '@carol'],
			['dave', '@dave']
		]);
		expect(doc(out).body.textContent?.trim()).toBe("thanks @bob. And @carol's idea, (@dave)!");
	});

	it('is still sanitized: a raw anchor cannot pose as a mention, and markup stays inert', () => {
		const out = renderMarkdown(
			'<a data-mention="bob" href="https://evil/x">@bob</a> <img src=x onerror=alert(1)> @"><script>alert(1)</script>'
		);
		expect(mentions(out)).toEqual([]);
		expect(out).not.toContain('data-mention');
		expect(out).not.toContain('onerror');
		expect(out).not.toContain('<script');
	});
});

describe('mentionParts', () => {
	it('splits plain text into text and mentions', () => {
		expect(mentionParts('hi @bob and @سعيد_1.')).toEqual([
			{ text: 'hi ' },
			{ text: '@bob', mention: 'bob' },
			{ text: ' and ' },
			{ text: '@سعيد_1', mention: 'سعيد_1' },
			{ text: '.' }
		]);
	});
	it('skips emails, @@x and names outside the allowed set', () => {
		expect(mentionParts('a@b.co @@x')).toEqual([{ text: 'a@b.co @@x' }]);
		expect(mentionParts('@bob @code', new Set(['bob']))).toEqual([
			{ text: '@bob', mention: 'bob' },
			{ text: ' @code' }
		]);
	});
});

describe('extractMentions', () => {
	it('finds unique mentions including Arabic and skips code', () => {
		expect(extractMentions('hi @alice and @سعيد_1, `@code` @alice')).toEqual(['alice', 'سعيد_1']);
	});
	it('skips fenced code and emails', () => {
		expect(extractMentions('```\n@fenced\n```\nmail me@host.com @ok')).toEqual(['ok']);
	});
});

describe('excerpt', () => {
	it('returns plain text truncated with ellipsis', () => {
		expect(excerpt('# T\n\n**bold** text', 9)).toBe('T bold t…');
	});
	it('does not truncate short text and has no markup', () => {
		expect(excerpt('[a](http://x) <b>y</b>')).toBe('a y');
	});
	it('masks every spoiler, written ||…|| or as an author span', () => {
		expect(excerpt('The killer is ||Dr. **Bob**||. ||Twice||!')).toBe(
			`The killer is ${SPOILER_MASK}. ${SPOILER_MASK}!`
		);
		const raw = excerpt('a <span data-spoiler>hidden one</span> b');
		expect(raw).toBe(`a ${SPOILER_MASK} b`);
		// cut after the mask, the hidden text still never shows
		expect(excerpt('||the butler did it|| and more text here', 8)).not.toMatch(/butler|did/);
	});
	it('keeps ||…|| that is no spoiler (code, spaces inside)', () => {
		expect(excerpt('`||a||` and a || b || c')).toBe('||a|| and a || b || c');
	});
});

describe('spoilers', () => {
	const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
	const spoilers = (md: string) => [...doc(renderMarkdown(md)).querySelectorAll('[data-spoiler]')];
	const texts = (md: string) => spoilers(md).map((s) => s.textContent);

	it('renders ||text|| as a covered spoiler button named by the layout label', () => {
		const [s, ...rest] = spoilers('The end: ||Rosebud **was** the sled||.');
		expect(rest).toEqual([]);
		expect(s.tagName).toBe('SPAN');
		expect(s.innerHTML).toBe('Rosebud <strong>was</strong> the sled');
		expect(s.getAttribute('role')).toBe('button');
		expect(s.getAttribute('tabindex')).toBe('0');
		expect(s.getAttribute('aria-labelledby')).toBe(SPOILER_LABEL_ID);
		expect(s.hasAttribute('data-revealed')).toBe(false);
	});

	it('works in headings, lists, quotes and links, and links mentions inside', () => {
		expect(texts('# ||a||\n\n- ||b||\n\n> ||c||\n\n[x ||d||](/t/x)')).toEqual(['a', 'b', 'c', 'd']);
		expect(spoilers('||thanks @bob||')[0].querySelector('a[data-mention="bob"]')).not.toBeNull();
	});

	it('is no spoiler in inline code or a code block, and code inside one stays code', () => {
		expect(texts('`||a||` and\n\n```\n||b||\n```\n\n    ||c||')).toEqual([]);
		// the `||` in code does not close the one before it
		expect(texts('||a `b|| c`')).toEqual([]);
		expect(spoilers('||run `a || b` now||')[0].innerHTML).toBe('run <code>a || b</code> now');
	});

	it('does not span paragraphs, but may span lines of one', () => {
		expect(texts('a ||b\n\nc|| d')).toEqual([]);
		expect(texts('a ||b\nc|| d')).toEqual(['bc']);
	});

	it('needs text that neither starts nor ends with a space', () => {
		for (const md of ['||||', '|| ||', '||| |||', 'a || b || c', '|| a||', '||a ||', '||a', 'a||'])
			expect(texts(md), md).toEqual([]);
		expect(texts('x||y||z and ||a b||')).toEqual(['y', 'a b']);
	});

	it('leaves escaped pipes as text', () => {
		expect(texts('\\||a||')).toEqual([]);
		expect(renderMarkdown('\\||a||')).toContain('||a||');
		expect(texts('||a\\||b||')).toEqual(['a||b']);
	});

	it('turns an author span into the same covered spoiler, and ignores the attribute elsewhere', () => {
		const html = renderMarkdown(
			'<span data-spoiler="no" data-revealed aria-label="Nothing here" aria-hidden="true">x</span>' +
				' <a href="/x" data-spoiler>y</a> <p data-spoiler>z</p>'
		);
		const all = [...doc(html).querySelectorAll('[data-spoiler]')];
		expect(all).toHaveLength(1);
		const [s] = all;
		expect(s.tagName).toBe('SPAN');
		expect(s.getAttribute('data-spoiler')).toBe('');
		expect(s.hasAttribute('data-revealed')).toBe(false);
		expect(s.hasAttribute('aria-label')).toBe(false);
		expect(s.hasAttribute('aria-hidden')).toBe(false);
		expect(s.getAttribute('role')).toBe('button');
		expect(s.getAttribute('aria-labelledby')).toBe(SPOILER_LABEL_ID);
	});

	it('still strips author class, style and id, on spoilers too', () => {
		const html = renderMarkdown(
			'<span data-spoiler class="fixed inset-0 z-50" style="position:fixed" id="x">s</span> ||t||'
		);
		expect(html).not.toMatch(/\s(class|style|id)=/);
		expect(html).not.toContain('inset-0');
	});
});

describe('code blocks', () => {
	const code = (md: string) =>
		new DOMParser().parseFromString(renderMarkdown(md), 'text/html').querySelector('pre > code')!;

	it('marks the fence language in data-lang, never a class', () => {
		const c = code('```brainfuck\n+[-]>.\n```');
		expect(c.getAttribute('data-lang')).toBe('brainfuck');
		expect(c.hasAttribute('class')).toBe(false);
		expect(c.textContent).toBe('+[-]>.\n');
		expect(code('```\nplain\n```').hasAttribute('data-lang')).toBe(false);
	});

	it('escapes the code and the language', () => {
		const c = code('```x"onclick=alert(1)\nif (a < b && c) "<i>"\n```');
		expect(c.getAttribute('data-lang')).toBe('x"onclick=alert(1)');
		expect(c.hasAttribute('onclick')).toBe(false);
		expect(c.textContent).toBe('if (a < b && c) "<i>"\n');
		expect(c.children).toHaveLength(0);
	});

	it('drops an author class on raw code (no language- or hljs class gets through)', () => {
		const html = renderMarkdown('<pre><code class="language-js hljs fixed inset-0">x</code></pre>');
		expect(html).not.toMatch(/\sclass=/);
	});

	it('caches a block in a language without colours on the first render', () => {
		const parse = vi.spyOn(marked, 'parse');
		const md = '```nope\nx ' + Math.random() + '\n```';
		renderMarkdown(md);
		renderMarkdown(md);
		expect(parse).toHaveBeenCalledTimes(1);
		parse.mockRestore();
	});
});

describe('mediaSrc agrees with the post view', () => {
	const DM = 'http://dm.test:8383';

	beforeAll(async () => {
		await loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl: DM, space: 's' })
		})) as unknown as typeof fetch);
	});

	const urls = [
		'/x.png',
		`${DM}/public/payload/media/s/c/a.png`,
		`${DM}/managed/payload/media/s/c/a.png`,
		'https://evil.example/a.png',
		'javascript:alert(1)',
		'//evil.example/a.png'
	];

	for (const signedIn of [false, true]) {
		for (const u of urls) {
			it(`${u} (${signedIn ? 'signed in' : 'signed out'})`, () => {
				h.signedIn = signedIn;
				const tpl = document.createElement('template');
				tpl.innerHTML = renderMarkdown(`![x](${u})`);
				const src = tpl.content.querySelector('img')?.getAttribute('src') ?? null;
				expect(mediaSrc(u)).toBe(src);
			});
		}
	}
});

describe('renderSignature', () => {
	it('keeps inline marks and links with the shared link rules', () => {
		const out = renderSignature('**hi** [x](https://a.b)');
		expect(out).toContain('<strong>hi</strong>');
		expect(out).toContain('rel="nofollow');
		expect(out).toContain('target="_blank"');
	});
	it('allows no images, blocks, hostile attributes or script links', () => {
		expect(renderSignature('![i](/x.png)')).not.toContain('<img');
		expect(renderSignature('# H')).not.toContain('<h1');
		expect(renderSignature('- a')).not.toContain('<li');
		expect(renderSignature('<b onclick=x>y</b>')).not.toContain('onclick');
		expect(renderSignature('[x](javascript:alert(1))')).not.toContain('javascript:');
	});
	it('links no mentions and sets up no spoilers', () => {
		expect(renderSignature('hi @alice')).not.toContain('data-mention');
		expect(renderSignature('||s||')).not.toContain('data-spoiler');
	});
	it('breaks lines and returns empty for blank input', () => {
		expect(renderSignature('a\nb')).toContain('<br>');
		expect(renderSignature('   ')).toBe('');
	});
	it('drops data-* and aria-* attributes', () => {
		const a = renderSignature('<a data-mention="x" aria-label="y" href="https://a.b">t</a>');
		expect(a).not.toMatch(/data-|aria-/);
		expect(renderSignature('<strong data-spoiler>s</strong>')).not.toMatch(/data-|aria-/);
	});
	it('neutralizes hostile links through the shared hook', () => {
		expect(renderSignature('[x](&#106;avascript:alert(1))')).not.toMatch(/javascript:/i);
		expect(renderSignature('<a href="java&#x09;script:alert(1)">x</a>')).not.toMatch(
			/javascript:/i
		);
		expect(renderSignature('[x](data:text/html,hi)')).not.toContain('data:');
		const out = renderSignature(
			'<a href="https://a.b" target="_self" rel="opener" style="x" id="y" class="z">x</a>'
		);
		expect(out).toContain('target="_blank"');
		expect(out).toMatch(/rel="[^"]*nofollow/);
		expect(out).not.toMatch(/style=|id=|class=/);
	});
	it('drops svg and math', () => {
		const out = renderSignature('<svg onload=alert(1)></svg><math></math>');
		expect(out).not.toMatch(/<svg|<math|onload/);
	});
	it('keeps its cache apart from renderMarkdown', () => {
		renderSignature('# H');
		expect(renderMarkdown('# H')).toContain('<h1');
	});
});

describe("a moved post's own images load from where the post is now", () => {
	const DMU = 'https://f.test';
	const at = (subpath: string, shortname: string) => ({ subpath, shortname });
	const file = (path: string) => `${DMU}/public/payload/media/s/${path}?v=1`;

	beforeEach(async () => {
		h.signedIn = false;
		await loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl: DMU, space: 's' })
		})) as unknown as typeof fetch);
	});

	it("points a thread's own image at the category it was moved to", () => {
		const out = renderMarkdown(
			`![a](${file('c/pub/general/t1/m1.png')})`,
			at('/c/pub/movable', 't1')
		);
		expect(out).toContain(`<img src="${file('c/pub/movable/t1/m1.png')}"`);
	});

	it("points a reply's own image at the thread it was moved to", () => {
		const out = renderMarkdown(
			`![a](${file('c/pub/general/t1/r1/m1.png')})`,
			at('/c/pub/general/t2', 'r1')
		);
		expect(out).toContain(`<img src="${file('c/pub/general/t2/r1/m1.png')}"`);
	});

	it("points a link to the post's own file the same way", () => {
		const out = renderMarkdown(
			`[f](${file('c/pub/general/t1/m1.pdf')})`,
			at('/c/pub/movable', 't1')
		);
		expect(out).toContain(`href="${file('c/pub/movable/t1/m1.pdf')}"`);
	});

	it("leaves another post's file, another space's file and a post that never moved alone", () => {
		const other = file('c/pub/general/t9/r9/m1.png');
		expect(renderMarkdown(`![a](${other})`, at('/c/pub/general/t2', 'r1'))).toContain(
			`<img src="${other}"`
		);
		const otherSpace = `${DMU}/public/payload/media/x/c/pub/general/t1/m1.png`;
		expect(renderMarkdown(`![a](${otherSpace})`, at('/c/pub/movable', 't1'))).toContain(
			`<img src="${otherSpace}"`
		);
		const home = file('c/pub/general/t1/m1.png');
		expect(renderMarkdown(`![a](${home})`, at('/c/pub/general', 't1'))).toContain(
			`<img src="${home}"`
		);
		expect(renderMarkdown(`![a](${home})`)).toContain(`<img src="${home}"`);
	});

	it('renders the same text for posts in different places differently', () => {
		const md = `![a](${file('c/pub/general/t1/m1.png')})`;
		expect(renderMarkdown(md, at('/c/pub/a', 't1'))).toContain('/c/pub/a/t1/m1.png');
		expect(renderMarkdown(md, at('/c/pub/b', 't1'))).toContain('/c/pub/b/t1/m1.png');
	});

	it('mediaSrc re-points the same way', () => {
		expect(mediaSrc(file('c/pub/general/t1/m1.png'), at('/c/pub/movable', 't1'))).toBe(
			file('c/pub/movable/t1/m1.png')
		);
	});
});

describe('renderAnnouncement', () => {
	it('keeps bold, italic and links, on one line', () => {
		const out = renderAnnouncement('**Down** at *noon*: see [status](https://status.example)\nok');
		expect(out).toContain('<strong>Down</strong>');
		expect(out).toContain('<em>noon</em>');
		expect(out).toContain('href="https://status.example"');
		expect(out).toContain('rel="nofollow noopener noreferrer"');
		expect(out).toContain('target="_blank"');
		expect(out).not.toContain('<br');
	});

	it('is inert: no scripts, handlers, images, unsafe links or block markup', () => {
		const out = renderAnnouncement(
			'<script>alert(1)</script><img src=x onerror=alert(1)> [x](javascript:alert(1)) <a href="https://e.com" onclick="x()" style="position:fixed" class="fixed" data-x="1" aria-label="y">e</a> # h <iframe src="https://evil"></iframe> ||spoiler|| @bob'
		);
		expect(out).not.toMatch(/<(script|img|iframe|h1|span|p)\b/);
		expect(out).not.toMatch(/javascript:|onerror|onclick|style=|class=|data-|aria-/);
		expect(out).not.toContain('data-mention');
	});

	it('is empty for no text', () => {
		expect(renderAnnouncement('')).toBe('');
		expect(renderAnnouncement('   ')).toBe('');
	});
});

describe('math and diagram placeholders', () => {
	const doc = (md: string) => new DOMParser().parseFromString(renderMarkdown(md), 'text/html');
	const maths = (md: string) =>
		Array.from(doc(md).querySelectorAll('[data-math]')).map(
			(el) => [el.tagName, el.getAttribute('data-math'), el.textContent] as const
		);

	it('marks $…$ and $$…$$ with their source as written, left to right, kept from translation', () => {
		expect(maths('Euler: $e^{i\\pi} + 1 = 0$, and $$\\int_0^1 x\\,dx$$ too')).toEqual([
			['SPAN', 'inline', '$e^{i\\pi} + 1 = 0$'],
			['SPAN', 'display', '$$\\int_0^1 x\\,dx$$']
		]);
		const el = doc('$x$').querySelector('[data-math]')!;
		expect(el.getAttribute('dir')).toBe('ltr');
		expect(el.hasAttribute('data-no-translate')).toBe(true);
	});

	it('keeps prices as text: "$5 and $10"', () => {
		expect(maths('It costs $5 and $10.')).toEqual([]);
		expect(doc('It costs $5 and $10.').body.textContent).toContain('It costs $5 and $10.');
	});

	it('reads \\$ as a dollar, outside a formula and in one', () => {
		expect(maths('\\$x$ costs, and $a\\$b$')).toEqual([['SPAN', 'inline', '$a\\$b$']]);
		expect(doc('\\$x$ costs').body.textContent).toContain('$x$ costs');
	});

	it('keeps $ literal in code spans and code blocks', () => {
		expect(maths('`$x$` and `$5 and $10`')).toEqual([]);
		expect(doc('`$x$`').querySelector('code')?.textContent).toBe('$x$');
		expect(maths('$5 and `echo a$` x$')).toEqual([]);
		expect(maths('```\n$x$ and $$y$$\n```')).toEqual([]);
		expect(maths('```sh\necho "$HOME$"\n```')).toEqual([]);
		expect(maths('    $$x$$')).toEqual([]);
	});

	it('keeps the formula as text: `<` and `&` are escaped, not markup', () => {
		const el = doc('$a<b && c>d$ <b>x</b>').querySelector('[data-math]')!;
		expect(el.textContent).toBe('$a<b && c>d$');
		expect(el.children).toHaveLength(0);
	});

	it('pairs no emphasis across a formula, and works inside emphasis, tables and spoilers', () => {
		expect(maths('*x $a*b*c$ y*')).toEqual([['SPAN', 'inline', '$a*b*c$']]);
		expect(doc('*x $a*b*c$ y*').querySelector('em > [data-math]')).not.toBeNull();
		expect(doc('**b $x$**').querySelector('strong > [data-math]')).not.toBeNull();
		expect(maths('| a | b |\n|---|---|\n| $x^2$ | $y$ |')).toHaveLength(2);
		expect(doc('||$x$||').querySelector('span[data-spoiler] > [data-math]')).not.toBeNull();
	});

	it('reads a $$ block right after a paragraph line, list-like lines and \\\\ kept inside', () => {
		const d = doc('para line\n$$\nx = a \\\\ b\n- c\n$$\nafter');
		expect(d.querySelector('p')?.textContent).toBe('para line');
		const block = d.querySelector('div[data-math="display"] > pre > code')!;
		expect(block.textContent).toBe('$$\nx = a \\\\ b\n- c\n$$\n');
		expect(d.querySelector('ul')).toBeNull();
	});

	it('wraps a ```math fence and a ```mermaid fence, their source in the code block', () => {
		const d = doc('```math\n\\frac{a}{b}\n```\n\n```Mermaid\nflowchart LR\n  A --> B\n```');
		const math = d.querySelector('div[data-math="fence"] > pre > code')!;
		expect(math.textContent).toBe('\\frac{a}{b}\n');
		const diagram = d.querySelector('div[data-diagram] > pre > code')!;
		expect(diagram.textContent).toBe('flowchart LR\n  A --> B\n');
		expect(diagram.parentElement?.parentElement?.getAttribute('dir')).toBe('ltr');
		expect(diagram.closest('[data-no-translate]')).not.toBeNull();
		// neither is coloured as code
		expect(renderMarkdown('```mermaid\ngraph TD\n```')).not.toContain('hljs-');
	});

	it("keeps a malicious diagram's markup as text", () => {
		const html = renderMarkdown(
			'```mermaid\nflowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(2)</script>"]\n```'
		);
		const code = new DOMParser()
			.parseFromString(html, 'text/html')
			.querySelector('[data-diagram] code')!;
		expect(code.children).toHaveLength(0);
		expect(code.textContent).toContain('<img src=x onerror=alert(1)>');
		expect(html).not.toMatch(/<(img|script)\b/);
	});

	it('still sanitizes an author-written placeholder like any HTML', () => {
		const html = renderMarkdown(
			'<div data-diagram><pre><code><img src=x onerror=alert(1)><svg onload=alert(2)></svg></code></pre></div>' +
				'<span data-math="inline" onclick="x()"><iframe src="https://evil"></iframe>$x$</span>'
		);
		expect(html).not.toMatch(/onerror|onload|onclick|<svg|<iframe|<script/);
	});

	it('links no mentions in a formula, and a formula mentions no one', () => {
		const d = doc('@bob $@alice$');
		expect(Array.from(d.querySelectorAll('a[data-mention]'), (a) => a.textContent)).toEqual([
			'@bob'
		]);
		expect(extractMentions('@bob $@alice$ $$@carol$$')).toEqual(['bob']);
	});

	it('leaves $…$ as written in signatures and the announcement', () => {
		expect(renderSignature('price $x$ and $5')).toBe('price $x$ and $5');
		expect(renderAnnouncement('Win $x^2$!')).toBe('Win $x^2$!');
	});

	it('stays fast on posts full of dollars (each one scanned a bounded number of times)', () => {
		const N = 20_000;
		const bodies = [
			'$a '.repeat(N),
			'$$a'.repeat(N),
			'$$' + 'a$'.repeat(N),
			'$' + 'a'.repeat(N * 4),
			'line\n$$x$$ y'.repeat(N / 4),
			'p\n\n'.repeat(N / 4) + '$$\nx\n$$',
			'*a $b* '.repeat(N / 2)
		];
		// the lexer is where formulas are found (no DOM work, so the test stays light)
		const lex = (md: string) => {
			const t0 = performance.now();
			marked.lexer(md);
			return performance.now() - t0;
		};
		for (const md of bodies) {
			// the same post without a formula, for comparison (as busy a machine, as much text)
			const plain = lex(md.replace(/\$/g, '§'));
			expect(lex(md), md.slice(0, 20)).toBeLessThan(plain * 10 + 150);
		}
	});

	it('shows a formula as its source and a diagram as [diagram] in an excerpt', () => {
		expect(
			excerpt('Area $\\pi r^2$ and\n\n```mermaid\nflowchart LR\nA-->B\n```\n\n$$x$$ end')
		).toBe('Area $\\pi r^2$ and [diagram] $$x$$ end');
	});

	it("keeps forcing links' target and rel when another library hooks DOMPurify's default instance", async () => {
		// Mermaid adds these two hooks to the shared default instance for good, the first time it
		// sanitizes a label: they would give an author's link its own target back
		const { default: shared } = await import('dompurify');
		shared.addHook('beforeSanitizeAttributes', (node) => {
			if (node.tagName === 'A' && node.hasAttribute('target'))
				node.setAttribute('data-temp-href-target', node.getAttribute('target') ?? '');
		});
		shared.addHook('afterSanitizeAttributes', (node) => {
			if (node.tagName === 'A' && node.hasAttribute('data-temp-href-target')) {
				node.setAttribute('target', node.getAttribute('data-temp-href-target') ?? '');
				node.removeAttribute('data-temp-href-target');
				if (node.getAttribute('target') === '_blank') node.setAttribute('rel', 'noopener');
			}
		});
		try {
			for (const target of ['_top', '_blank']) {
				const a = doc(
					`<a href="https://e.example/${target}" target="${target}">x</a>`
				).querySelector('a')!;
				expect(a.getAttribute('target')).toBe('_blank');
				expect(a.getAttribute('rel')).toBe('nofollow noopener noreferrer');
			}
		} finally {
			shared.removeHooks('beforeSanitizeAttributes');
			shared.removeHooks('afterSanitizeAttributes');
		}
	});
});
