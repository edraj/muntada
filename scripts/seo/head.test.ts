// @vitest-environment node
// No DOM here: the generator runs on a bare Node, so these must pass without one.
import { describe, expect, it } from 'vitest';
import {
	EXCERPT_SOURCE_MAX,
	SPOILER_MASK,
	categoryHead,
	clip,
	excerptOf,
	homeHead,
	isPrivatePath,
	jsonLdScript,
	jsonLdText,
	markdownBlocks,
	markdownText,
	pageHead,
	pickText,
	renderHead,
	robotsTxt,
	threadHead,
	visitorCanRead
} from './head.mjs';

const site = {
	origin: 'https://forum.example/',
	name: 'Montada',
	tagline: 'A forum',
	locale: 'en' as const,
	image: 'https://forum.example/api/public/payload/media/montada/settings/forum/logo.png'
};

const thread = {
	category: 'general',
	shortname: 'abc123',
	title: 'Hello world',
	body: 'First **bold** line.\n\nSecond [link](https://x.example) and ![a cat](/img.png).',
	author: { shortname: 'alice', name: 'Alice' },
	published: '2026-12-01T10:00:00.000Z',
	modified: '2026-12-02T10:00:00.000Z',
	comments: 3,
	tags: ['news']
};

describe('markdownBlocks', () => {
	it('reads paragraphs, headings, lists, quotes and tables as plain text', () => {
		const md = [
			'# Title here',
			'',
			'Some *em* and __strong__ and `code ||x||` and ~~gone~~.',
			'',
			'- one',
			'- [x] two',
			'1. three',
			'',
			'> quoted',
			'> more',
			'',
			'| a | b |',
			'|---|---|',
			'| 1 | ||secret|| |',
			'',
			'---',
			'[ref]: https://x.example'
		].join('\n');
		expect(markdownBlocks(md).map((b) => b.text)).toEqual([
			'Title here',
			'Some em and strong and code ||x|| and gone.',
			'one',
			'two',
			'three',
			'quoted more',
			'a · b',
			`1 · ${SPOILER_MASK}`
		]);
	});

	it('keeps code blocks as written', () => {
		expect(markdownBlocks('before\n\n```js\nconst a = 1;\n  b();\n```\nafter')).toEqual([
			{ text: 'before', code: false },
			{ text: 'const a = 1;\n  b();', code: true },
			{ text: 'after', code: false }
		]);
	});

	it('never shows a spoiler, even one a table row or spaces would hide', () => {
		for (const md of [
			'x||| a ||secret||',
			'|||secret||',
			'||| a||secret||',
			'a || b ||secret||',
			'`code` ||secret|| `more`',
			'||secret `code`||',
			'||secret||',
			'a ||secret|| b',
			'|| secret ||',
			'||sec\nret||',
			'| x | ||secret|| |',
			'||**secret**||'
		]) {
			expect(markdownText(md)).not.toContain('secret');
			expect(markdownText(md)).toContain(SPOILER_MASK);
		}
	});

	it('drops HTML tags and scripts but keeps the text, links and images as their text', () => {
		expect(
			markdownText('Hi <b>there</b> <script>alert(1)</script><https://a.example> [t](u) ![alt](s)')
		).toBe('Hi there https://a.example t alt');
		expect(markdownText('a &amp; b &lt;i&gt; &#1605;')).toBe('a & b <i> م');
		expect(markdownText('snake_case_name and 2*3*4')).toBe('snake_case_name and 2*3*4');
	});

	it('reads Arabic as it is', () => {
		expect(markdownText('## مرحبا **بكم**\n\nنص عربي.')).toBe('مرحبا بكم\n\nنص عربي.');
	});
});

describe('linear time on hostile posts', () => {
	const N = 200_000;
	const bodies: Record<string, string> = {
		'an unclosed spoiler': '||' + 'a'.repeat(N),
		'spoiler openers': '||a'.repeat(N / 3),
		'an unclosed code span': '`' + 'a'.repeat(N),
		'code span runs': '``a`'.repeat(N / 4),
		'both, mixed': ('||a`b' + '``c').repeat(N / 8),
		'link openers': '[a'.repeat(N / 2),
		'image openers': '![a]('.repeat(N / 5),
		'emphasis openers': '**a '.repeat(N / 4),
		'strike openers': '~~a '.repeat(N / 4),
		'comment openers': '<!--'.repeat(N / 4),
		'script openers': '<script '.repeat(N / 8),
		'a long heading': '# a' + ' '.repeat(N) + 'b',
		'a long line of spaces': 'a' + ' '.repeat(N) + 'b'
	};
	it.each(Object.entries(bodies))('%s: well under 100 ms', (_name, md) => {
		for (const run of [() => excerptOf(md), () => markdownBlocks(md)]) {
			const t0 = performance.now();
			run();
			expect(performance.now() - t0).toBeLessThan(100);
		}
	});

	it('reads at most EXCERPT_SOURCE_MAX characters for a description, a cut spoiler hidden', () => {
		const md = 'x'.repeat(EXCERPT_SOURCE_MAX - 4) + ' ||secret words||';
		expect(excerptOf(md, 100_000)).not.toContain('sec');
		expect(excerptOf('<b></b>'.repeat(5000) + '||secret||', 100_000)).not.toContain('sec');
	});
});

describe('clip and excerptOf', () => {
	it('cuts at a word break with an ellipsis, by code points', () => {
		expect(clip('short text')).toBe('short text');
		const long = 'word '.repeat(50);
		const c = clip(long, 30);
		expect(c.endsWith('…')).toBe(true);
		expect(Array.from(c).length).toBeLessThanOrEqual(30);
		expect(c).toBe('word word word word word word…');
		// an emoji is never cut in half
		expect(clip('😀'.repeat(10), 5)).toBe('😀😀😀😀…');
	});

	it('makes one line of a post', () => {
		expect(excerptOf('a\n\nb\n\n```\nc\n```')).toBe('a b c');
	});
});

describe('jsonLdText', () => {
	it('can neither close the script nor open a comment', () => {
		const text = jsonLdText({ t: '</script><!-- & \u2028\u2029' });
		expect(text).not.toMatch(/[<>&\u2028\u2029]/);
		expect(JSON.parse(text)).toEqual({ t: '</script><!-- & \u2028\u2029' });
		expect(jsonLdScript({ a: 1 }, ' data-seo')).toBe(
			'<script data-seo type="application/ld+json">{"a":1}</script>'
		);
	});
});

describe('heads', () => {
	it('home: the name, the tagline, WebSite with its search', () => {
		const h = homeHead(site, { index: true });
		expect(h.title).toBe('Montada');
		expect(h.description).toBe('A forum');
		expect(h.canonical).toBe('https://forum.example/');
		expect(h.jsonLd).toEqual([
			{
				'@context': 'https://schema.org',
				'@type': 'WebSite',
				name: 'Montada',
				url: 'https://forum.example/',
				description: 'A forum',
				inLanguage: 'en',
				potentialAction: {
					'@type': 'SearchAction',
					target: {
						'@type': 'EntryPoint',
						urlTemplate: 'https://forum.example/search?q={search_term_string}'
					},
					'query-input': 'required name=search_term_string'
				}
			}
		]);
	});

	it('a thread: title, description, canonical, Open Graph, Twitter and its JSON-LD', () => {
		const h = threadHead(site, {
			category: { key: 'general', name: 'General', description: 'Talk' },
			parents: [{ key: 'top', name: 'Top' }],
			thread,
			index: true
		});
		expect(h.title).toBe('Hello world · General · Montada');
		expect(h.description).toBe('First bold line. Second link and a cat.');
		expect(h.canonical).toBe('https://forum.example/t/general/abc123');
		const meta = Object.fromEntries(h.meta.map((m) => [m.name ?? m.property, m.content]));
		expect(meta).toMatchObject({
			'og:type': 'article',
			'og:title': 'Hello world',
			'og:url': 'https://forum.example/t/general/abc123',
			'og:image': site.image,
			'og:locale': 'en_US',
			'article:published_time': thread.published,
			'article:section': 'General',
			'article:tag': 'news',
			'twitter:card': 'summary'
		});
		expect(meta.robots).toBeUndefined();
		const [post, trail] = h.jsonLd as Record<string, unknown>[];
		expect(post).toMatchObject({
			'@type': 'DiscussionForumPosting',
			headline: 'Hello world',
			url: 'https://forum.example/t/general/abc123',
			author: { '@type': 'Person', name: 'Alice', url: 'https://forum.example/u/alice' },
			datePublished: thread.published,
			dateModified: thread.modified,
			commentCount: 3,
			text: 'First bold line. Second link and a cat.'
		});
		expect(trail).toMatchObject({
			'@type': 'BreadcrumbList',
			itemListElement: [
				{ position: 1, name: 'Montada', item: 'https://forum.example/' },
				{ position: 2, name: 'Top', item: 'https://forum.example/c/top' },
				{ position: 3, name: 'General', item: 'https://forum.example/c/general' },
				{ position: 4, name: 'Hello world', item: 'https://forum.example/t/general/abc123' }
			]
		});
	});

	it('a thread with replies (a snapshot): Comment entries; no count while unknown', () => {
		const h = threadHead(site, {
			category: { key: 'general', name: 'General' },
			thread: { ...thread, comments: null, modified: undefined },
			comments: [
				{
					shortname: 'r1',
					text: 'A reply',
					author: { shortname: 'bob' },
					published: '2026-12-01T11:00:00.000Z'
				}
			],
			index: true
		});
		const post = h.jsonLd[0];
		expect(post.commentCount).toBeUndefined();
		expect(post.dateModified).toBe(thread.published);
		expect(post.comment).toEqual([
			{
				'@type': 'Comment',
				url: 'https://forum.example/t/general/abc123#r1',
				text: 'A reply',
				author: { '@type': 'Person', name: 'bob', url: 'https://forum.example/u/bob' },
				datePublished: '2026-12-01T11:00:00.000Z'
			}
		]);
	});

	it('a page not to index: noindex, a title and a description, nothing else', () => {
		const h = categoryHead(site, {
			category: { key: 'lounge', name: 'Lounge', description: 'Members only' },
			index: false
		});
		expect(h.title).toBe('Lounge · Montada');
		expect(h.canonical).toBeNull();
		expect(h.links).toEqual([]);
		expect(h.jsonLd).toEqual([]);
		expect(h.meta).toEqual([
			{ name: 'description', content: 'Members only' },
			{ name: 'robots', content: 'noindex' }
		]);
	});

	it('falls back to the tagline, then the name, for a description', () => {
		expect(pageHead(site, { path: '/x', titleParts: ['X'], index: true }).description).toBe(
			'A forum'
		);
		expect(
			pageHead({ ...site, tagline: '' }, { path: '/x', titleParts: [], index: true }).description
		).toBe('Montada');
	});

	it('renders every tag with data-seo, escaped', () => {
		const h = threadHead(site, {
			category: { key: 'general', name: 'Gen "eral"' },
			thread: { ...thread, title: '</script><b>$& "x"' },
			index: true
		});
		const html = renderHead(h);
		const tags = html.split('\n').map((l) => l.trim());
		expect(tags.every((l) => /^<(title|meta|link|script) data-seo[ >]/.test(l))).toBe(true);
		expect(html).toContain('<title data-seo>&lt;/script&gt;&lt;b&gt;$&amp; &quot;x&quot;');
		expect(html).toContain('content="Gen &quot;eral&quot;"');
		// one closing tag per JSON-LD script: the title's never closes it
		expect(html.match(/<\/script>/g)).toHaveLength(2);
	});
});

describe('access', () => {
	it('a visitor reads the public tiers while the forum does not require sign-in', () => {
		expect(['pub', 'pubreply', 'pubstaff'].every((t) => visitorCanRead(t, false))).toBe(true);
		expect(
			['mem', 'memreply', 'memstaff', 'staff', 'priv'].some((t) => visitorCanRead(t, false))
		).toBe(false);
		expect(visitorCanRead('pub', true)).toBe(false);
	});

	it('knows the private pages by path', () => {
		for (const p of ['/admin', '/admin/users', '/new', '/search', '/saved', '/members', '/drafts'])
			expect(isPrivatePath(p), p).toBe(true);
		for (const p of ['/', '/newsletter', '/c/new', '/t/general/x', '/tag/search', '/events'])
			expect(isPrivatePath(p), p).toBe(false);
	});

	it('picks the text in the language, else the other one', () => {
		expect(pickText({ en: 'A', ar: 'ب' }, 'ar')).toBe('ب');
		expect(pickText({ en: 'A' }, 'ar')).toBe('A');
		expect(pickText(undefined, 'en')).toBe('');
	});
});

describe('robotsTxt', () => {
	it('disallows the private pages and names the sitemap', () => {
		const txt = robotsTxt({ sitemap: 'https://forum.example/sitemap.xml' });
		expect(txt).toContain('Disallow: /admin\n');
		expect(txt).toContain('Disallow: /search\n');
		expect(txt.endsWith('\nSitemap: https://forum.example/sitemap.xml\n')).toBe(true);
	});

	it('closes the whole site when the forum requires sign-in', () => {
		expect(robotsTxt({ closed: true, sitemap: 'https://x/sitemap.xml' })).toBe(
			'User-agent: *\nDisallow: /\n'
		);
	});
});
