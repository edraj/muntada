// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	toCategory,
	toPages,
	toReply,
	toSettings,
	toThread,
	type Category,
	type Forum
} from './forum.mjs';
import { categoryRecord, replyRecord, settingsEntry, threadRecord } from './forum.testkit';
import { homeHead } from './head.mjs';
import { buildOutput, sitemapXml, snapshotHtml, SNAPSHOT_ID, STRINGS } from './pages.mjs';

const INDEX = `<!doctype html>
<html lang="ar" dir="rtl">
	<head>
		<meta charset="utf-8" />
		<link href="/_app/immutable/entry/start.js" rel="modulepreload">
	</head>
	<body data-sveltekit-preload-data="hover">
		<div style="display: contents">
			<script>kit.start(app, document.currentScript.parentElement);</script>
		</div>
	</body>
</html>
`;

const site = {
	origin: 'https://forum.example',
	name: 'Montada',
	tagline: 'A forum',
	locale: 'en' as const
};

describe('snapshotHtml', () => {
	it('adds the head before </head> and the copy after the app body div, with lang and dir', () => {
		const head = homeHead(site, { index: true });
		const html = snapshotHtml(INDEX, head, '<h1>Hi $& $1</h1>');
		expect(html).toContain('<html lang="en" dir="ltr">');
		expect(html).not.toContain('<html lang="ar"');
		const headEnd = html.indexOf('</head>');
		expect(html.indexOf('<title data-seo>Montada</title>')).toBeLessThan(headEnd);
		expect(html.indexOf('<style data-seo>')).toBeLessThan(headEnd);
		// outside SvelteKit's div, inside the body, written as given ($& is not a pattern)
		const snap = html.indexOf(`<div id="${SNAPSHOT_ID}"><h1>Hi $& $1</h1></div>`);
		expect(snap).toBeGreaterThan(html.lastIndexOf('</div>', snap - 1));
		expect(snap).toBeGreaterThan(html.indexOf('</script>'));
		expect(snap).toBeLessThan(html.indexOf('</body>'));
		expect(html.startsWith('<!doctype html>\n<html')).toBe(true);
	});

	it('refuses a snapshot as its index.html, and a page without its tags', () => {
		const head = homeHead(site, { index: true });
		const once = snapshotHtml(INDEX, head, '');
		expect(() => snapshotHtml(once, head, '')).toThrow(/is a snapshot/);
		expect(() => snapshotHtml('<html><body></body></html>', head, '')).toThrow(/no <html>/);
	});
});

describe('sitemapXml', () => {
	it('escapes each address and dates the ones it knows', () => {
		expect(
			sitemapXml([
				{ loc: 'https://f.example/t/a/b?x=1&y=2', lastmod: new Date('2026-12-01T10:00:00Z') },
				{ loc: 'https://f.example/c/%D8%B9' }
			])
		).toBe(
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
				'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
				'\t<url><loc>https://f.example/t/a/b?x=1&amp;y=2</loc><lastmod>2026-12-01T10:00:00.000Z</lastmod></url>\n' +
				'\t<url><loc>https://f.example/c/%D8%B9</loc></url>\n' +
				'</urlset>\n'
		);
	});
});

function forum(over: Partial<Forum> = {}): Forum {
	const categories = [
		toCategory(
			categoryRecord('kitchen', 'pub', { order: 1, name: { en: 'Kitchen', ar: 'المطبخ' } })
		),
		toCategory(categoryRecord('baking', 'pub', { parent: 'kitchen', order: 1 })),
		toCategory(categoryRecord('lounge', 'mem', { order: 2 }))
	] as Category[];
	const [kitchen, baking] = categories;
	const t1 = toThread(
		threadRecord('c/pub/baking', 'bread', {
			title: 'Bread </script> & "rolls"',
			body: 'Knead ||the secret|| well.\n\n```\nflour < water\n```',
			tags: ['dough']
		}),
		baking
	)!;
	t1.replies = 3;
	t1.lastReply = new Date('2026-12-03T10:00:00Z');
	const t2 = toThread(
		threadRecord('c/pub/kitchen', 'soup', { title: 'شوربة' }, { owner: 'bob' }),
		kitchen
	)!;
	return {
		settings: toSettings(settingsEntry()),
		closed: false,
		pages: toPages(null),
		categories,
		publicCategories: [kitchen, baking],
		threads: [t1, t2],
		replies: new Map([
			[
				'/c/pub/baking/bread',
				[toReply(replyRecord('c/pub/baking/bread', 'r1', { body: '<b>hi</b> there' }))!]
			]
		]),
		names: new Map([['alice', 'Alice A.']]),
		truncated: false,
		...over
	};
}

const out = (f: Forum) =>
	buildOutput(f, { origin: 'https://forum.example', indexHtml: INDEX, image: null });

/** The JSON-LD blocks of a page. */
const ldOf = (html: string) =>
	[...html.matchAll(/<script data-seo type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
		(m) => JSON.parse(m[1]) as Record<string, unknown>
	);

describe('buildOutput', () => {
	it('writes the home page, each public category and thread, the feeds, the sitemap and robots.txt', () => {
		const o = out(forum());
		expect([...o.files.keys()].sort()).toEqual([
			'c/baking/feed.xml',
			'c/baking/index.html',
			'c/kitchen/feed.xml',
			'c/kitchen/index.html',
			'feed.xml',
			'index.html',
			'robots.txt',
			'sitemap.xml',
			't/baking/bread/index.html',
			't/kitchen/soup/index.html'
		]);
		expect(o.counts).toEqual({ categories: 2, threads: 2, urls: 5, feeds: 3 });
		expect(o.files.get('feed.xml')).toContain('<link>https://forum.example/t/kitchen/soup</link>');
		expect(o.files.get('robots.txt')).toContain('\nSitemap: https://forum.example/sitemap.xml\n');
		const sitemap = o.files.get('sitemap.xml')!;
		expect(sitemap).toContain(
			'<loc>https://forum.example/t/baking/bread</loc><lastmod>2026-12-03T10:00:00.000Z</lastmod>'
		);
		expect(sitemap).not.toContain('lounge');
		// the feeds are not pages
		expect(sitemap).not.toContain('feed.xml');
		for (const [path, html] of o.files) expect(html, path).not.toContain('lounge');
	});

	it('the home page and each category name their feed; a thread names none', () => {
		const o = out(forum());
		const alternate = (path: string) =>
			[...o.files.get(path)!.matchAll(/<link data-seo rel="alternate"[^>]*\/>/g)].map((m) => m[0]);
		expect(alternate('index.html')).toEqual([
			'<link data-seo rel="alternate" type="application/rss+xml" title="Montada" href="https://forum.example/feed.xml" />'
		]);
		expect(alternate('c/baking/index.html')).toEqual([
			'<link data-seo rel="alternate" type="application/rss+xml" title="Baking · Montada" href="https://forum.example/c/baking/feed.xml" />'
		]);
		expect(alternate('t/baking/bread/index.html')).toEqual([]);
	});

	it("a thread's snapshot: its head, its trail, its text and first replies, escaped", () => {
		const html = out(forum()).files.get('t/baking/bread/index.html')!;
		expect(html).toContain(
			'<title data-seo>Bread &lt;/script&gt; &amp; &quot;rolls&quot; · Baking · Montada</title>'
		);
		expect(html).toContain(
			'<link data-seo rel="canonical" href="https://forum.example/t/baking/bread" />'
		);
		const [post, trail] = ldOf(html);
		expect(post).toMatchObject({
			'@type': 'DiscussionForumPosting',
			headline: 'Bread </script> & "rolls"',
			author: { name: 'Alice A.', url: 'https://forum.example/u/alice' },
			commentCount: 3,
			keywords: 'dough',
			comment: [{ '@type': 'Comment', text: 'hi there', author: { name: 'bob' } }]
		});
		expect((trail.itemListElement as { name: string }[]).map((x) => x.name)).toEqual([
			'Montada',
			'Kitchen',
			'Baking',
			'Bread </script> & "rolls"'
		]);
		const copy = html.slice(html.indexOf(`<div id="${SNAPSHOT_ID}">`));
		expect(copy).toContain(
			'<nav><ol><li><a href="/">Montada</a></li><li><a href="/c/kitchen">Kitchen</a></li><li><a href="/c/baking">Baking</a></li></ol></nav>'
		);
		expect(copy).toContain('<h1>Bread &lt;/script&gt; &amp; &quot;rolls&quot;</h1>');
		expect(copy).toContain('<a href="/u/alice">Alice A.</a>');
		expect(copy).toContain('<p>Knead ░░░░ well.</p><pre>flour &lt; water</pre>');
		expect(copy).toContain(`<h2>${STRINGS.en.replies} (3)</h2><article id="r1">`);
		expect(copy).toContain('<p>hi there</p>');
		expect(copy).not.toContain('secret');
		expect(copy).not.toContain('<b>');
		// one closing tag per opened script: none of the text closes one
		expect(html.match(/<script[\s>]/g)?.length).toBe(html.match(/<\/script>/g)?.length);
	});

	it('home and categories: names, lists and links in the forum language', () => {
		const f = forum();
		f.settings = { ...f.settings, locale: 'ar' };
		const o = out(f);
		const home = o.files.get('index.html')!;
		expect(home).toContain('<html lang="ar" dir="rtl">');
		expect(home).toContain('<title data-seo>منتدى</title>');
		expect(home).toContain(`<h2>${STRINGS.ar.categories}</h2>`);
		expect(home).toContain(`<h2>${STRINGS.ar.latest}</h2>`);
		expect(home).toContain('<a href="/t/kitchen/soup">شوربة</a>');
		expect(ldOf(home).map((x) => x['@type'])).toEqual(['WebSite']);
		const kitchen = o.files.get('c/kitchen/index.html')!;
		expect(kitchen).toContain('<h1>المطبخ</h1>');
		expect(kitchen).toContain('<li><a href="/c/baking">Baking</a></li>');
		expect(ldOf(kitchen).map((x) => x['@type'])).toEqual(['BreadcrumbList', 'CollectionPage']);
	});

	it('the Rules and About pages: a snapshot and a sitemap URL each once written, escaped', () => {
		const f = forum({
			pages: {
				rules: '## Be kind\n\nNo <script>alert(1)</script> spam ||here||.',
				about: 'A forum about **bread**.',
				updated: new Date('2026-12-05T09:00:00Z')
			}
		});
		f.settings = { ...f.settings, pages: { rules: true, about: true } };
		const o = out(f);
		expect(o.counts.urls).toBe(7);
		const rules = o.files.get('rules/index.html')!;
		expect(rules).toContain(`<title data-seo>${STRINGS.en.rules} · Montada</title>`);
		expect(rules).toContain('<link data-seo rel="canonical" href="https://forum.example/rules" />');
		expect(rules).toContain('<meta data-seo name="description" content="Be kind No spam ░░░░." />');
		const copy = rules.slice(rules.indexOf(`<div id="${SNAPSHOT_ID}">`));
		expect(copy).toContain('<nav><ol><li><a href="/">Montada</a></li></ol></nav>');
		expect(copy).toContain(`<h1>${STRINGS.en.rules}</h1><p>Be kind</p>`);
		expect(copy).not.toContain('<script>');
		expect(copy).not.toContain('here');
		expect(o.files.get('about/index.html')).toContain('<p>A forum about bread.</p>');
		const sitemap = o.files.get('sitemap.xml')!;
		expect(sitemap).toContain(
			'<loc>https://forum.example/rules</loc><lastmod>2026-12-05T09:00:00.000Z</lastmod>'
		);
		expect(sitemap).toContain('<loc>https://forum.example/about</loc>');

		// in the forum language
		f.settings = { ...f.settings, locale: 'ar' };
		expect(out(f).files.get('about/index.html')).toContain(
			`<title data-seo>${STRINGS.ar.about} · منتدى</title>`
		);
	});

	it('no snapshot for a page the settings do not flag, or one without text', () => {
		const f = forum({ pages: { rules: '   ', about: 'Stale text', updated: null } });
		f.settings = { ...f.settings, pages: { rules: true, about: false } };
		const o = out(f);
		expect(o.files.has('rules/index.html')).toBe(false);
		expect(o.files.has('about/index.html')).toBe(false);
		expect(o.files.get('sitemap.xml')).not.toMatch(/\/(rules|about)</);
		expect(o.counts.urls).toBe(5);
	});

	it('a forum that requires sign-in: everything disallowed, an empty sitemap, no snapshots', () => {
		const o = out(forum({ closed: true }));
		expect([...o.files.keys()].sort()).toEqual(['robots.txt', 'sitemap.xml']);
		expect(o.files.get('robots.txt')).toBe('User-agent: *\nDisallow: /\n');
		expect(o.files.get('sitemap.xml')).not.toContain('<url>');
	});
});
