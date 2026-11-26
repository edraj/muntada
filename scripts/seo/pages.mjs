// @ts-check
/**
 * The generator's output from the forum it read (forum.mjs): one snapshot per page a visitor
 * reads (the home page, each public category, each public thread), the sitemap and robots.txt.
 * A snapshot is the app's built index.html with the page's head (head.mjs, the app's own) and
 * the page's readable text in `<div id="seo-snapshot">`, after SvelteKit's body div: crawlers
 * that don't run JavaScript read it, and the app drops it as it starts (src/lib/seo/snapshot.ts).
 * Everything an author wrote is escaped text: never their HTML.
 */
import {
	absoluteUrl,
	categoryHead,
	categoryPagePath,
	escapeHtml,
	excerptOf,
	homeHead,
	markdownBlocks,
	pickText,
	renderHead,
	robotsTxt,
	threadHead,
	threadPath,
	userPagePath,
	visitorCanRead
} from './head.mjs';
import { threadFolder } from './forum.mjs';

/** @typedef {import('./forum.mjs').Forum} Forum */
/** @typedef {import('./forum.mjs').Category} Category */
/** @typedef {import('./forum.mjs').Thread} Thread */
/** @typedef {import('./forum.mjs').Reply} Reply */
/** @typedef {import('./head.mjs').HeadModel} HeadModel */
/** @typedef {import('./head.mjs').SiteInput} SiteInput */
/** @typedef {import('./head.mjs').CategoryInput} CategoryInput */
/** @typedef {import('./head.mjs').Locale} Locale */

/** The id the app looks for (src/lib/seo/snapshot.ts SNAPSHOT_ID). */
export const SNAPSHOT_ID = 'seo-snapshot';

/**
 * The few words a snapshot shows, the app's own (src/lib/i18n: shell.categories,
 * shell.list_latest, lists.col_replies).
 */
export const STRINGS = Object.freeze({
	en: { categories: 'Categories', latest: 'Latest', replies: 'Replies' },
	ar: { categories: 'الأقسام', latest: 'الأحدث', replies: 'الردود' }
});

/** Threads the home page's snapshot lists (the newest). */
export const HOME_THREADS = 30;
/** Threads a category's snapshot lists (pinned, then the newest: its first page). */
export const CATEGORY_THREADS = 30;

/** Readable before the app's styles apply to anything: the snapshot shows until the app starts. */
const STYLE =
	'<style data-seo>' +
	`#${SNAPSHOT_ID}{max-width:48rem;margin:0 auto;padding:1rem;line-height:1.6}` +
	`#${SNAPSHOT_ID} h1{font-size:1.5rem;font-weight:600;margin:.75rem 0}` +
	`#${SNAPSHOT_ID} h2{font-size:1.125rem;font-weight:600;margin:1.5rem 0 .5rem}` +
	`#${SNAPSHOT_ID} p,#${SNAPSHOT_ID} li,#${SNAPSHOT_ID} pre{margin:.5rem 0}` +
	`#${SNAPSHOT_ID} pre{white-space:pre-wrap;overflow-wrap:anywhere}` +
	`#${SNAPSHOT_ID} a{text-decoration:underline}` +
	`#${SNAPSHOT_ID} nav ol{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0}` +
	`#${SNAPSHOT_ID} article{margin:1rem 0}` +
	'</style>';

/**
 * The app's index.html with the page's head and readable copy: `<html lang dir>` from the head,
 * the head's tags before `</head>`, the copy after SvelteKit's body div (before `</body>`).
 * @param {string} indexHtml
 * @param {HeadModel} head
 * @param {string} body the copy's inner HTML (escaped)
 */
export function snapshotHtml(indexHtml, head, body) {
	if (indexHtml.includes(`id="${SNAPSHOT_ID}"`) || /<[^>]+\sdata-seo[\s>]/.test(indexHtml)) {
		throw new Error("the web root's index.html is a snapshot, not the app's build");
	}
	const open = /<html\b[^>]*>/i.exec(indexHtml);
	const headEnd = indexHtml.indexOf('</head>');
	const bodyEnd = indexHtml.lastIndexOf('</body>');
	if (!open || headEnd < open.index || bodyEnd < headEnd) {
		throw new Error('index.html has no <html>, </head> or </body>');
	}
	return [
		indexHtml.slice(0, open.index),
		`<html lang="${head.lang}" dir="${head.dir}">`,
		indexHtml.slice(open.index + open[0].length, headEnd),
		'\t',
		renderHead(head),
		'\n\t\t',
		STYLE,
		'\n\t',
		indexHtml.slice(headEnd, bodyEnd),
		'\t',
		`<div id="${SNAPSHOT_ID}">${body}</div>`,
		'\n\t',
		indexHtml.slice(bodyEnd)
	].join('');
}

/**
 * @param {{ loc: string, lastmod?: Date | null }[]} urls absolute, percent-encoded
 */
export function sitemapXml(urls) {
	const rows = urls.map(
		(u) =>
			`\t<url><loc>${escapeHtml(u.loc)}</loc>` +
			(u.lastmod ? `<lastmod>${u.lastmod.toISOString()}</lastmod>` : '') +
			'</url>'
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...rows,
		'</urlset>',
		''
	].join('\n');
}

/** @param {(Date | null | undefined)[]} dates */
function latest(dates) {
	let out = /** @type {Date | null} */ (null);
	for (const d of dates) if (d && (!out || d > out)) out = d;
	return out;
}

/** @param {Thread} t */
export const activity = (t) => latest([t.created, t.edited, t.lastReply]) ?? t.created;

/**
 * `c`'s parents a visitor reads, the root first (src/lib/seo/route.ts parentsOf).
 * @param {Category} c
 * @param {Category[]} categories
 */
export function parentsOf(c, categories) {
	/** @type {Category[]} */
	const out = [];
	const seen = new Set([c.key]);
	let at = c.parent ? categories.find((x) => x.key === c.parent) : undefined;
	while (at && !seen.has(at.key)) {
		seen.add(at.key);
		if (visitorCanRead(at.tier, false)) out.unshift(at);
		const parent = at.parent;
		at = parent ? categories.find((x) => x.key === parent) : undefined;
	}
	return out;
}

/**
 * @param {Category} c
 * @param {Locale} locale
 * @returns {CategoryInput}
 */
const categoryInput = (c, locale) => ({
	key: c.key,
	name: pickText(c.name, locale) || c.key,
	description: pickText(c.description, locale)
});

/** @param {string} href @param {string} text */
const link = (href, text) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
/** @param {Date} d */
const time = (d) => `<time datetime="${d.toISOString()}">${d.toISOString().slice(0, 10)}</time>`;

/** A post's Markdown as escaped paragraphs and code blocks. */
/** @param {string} md */
function postHtml(md) {
	return markdownBlocks(md)
		.map((b) => (b.code ? `<pre>${escapeHtml(b.text)}</pre>` : `<p>${escapeHtml(b.text)}</p>`))
		.join('');
}

/** @param {{ name: string, url: string }[]} items */
function trailHtml(items) {
	return `<nav><ol>${items.map((c) => `<li>${link(c.url, c.name)}</li>`).join('')}</ol></nav>`;
}

/**
 * @typedef {object} OutputOptions
 * @property {string} origin
 * @property {string} indexHtml the app's built index.html
 * @property {string | null} image the forum's icon or logo, absolute, or null
 */

/**
 * @typedef {object} Output
 * @property {Map<string, string>} files by path inside the output folder ('index.html',
 *   'c/<key>/index.html', 't/<key>/<thread>/index.html', 'sitemap.xml', 'robots.txt')
 * @property {{ categories: number, threads: number, urls: number }} counts
 */

/**
 * Every file of one run.
 * @param {Forum} forum
 * @param {OutputOptions} o
 * @returns {Output}
 */
export function buildOutput(forum, o) {
	/** @type {Map<string, string>} */
	const files = new Map();
	const sitemapUrl = absoluteUrl(o.origin, '/sitemap.xml');
	if (forum.closed) {
		files.set('robots.txt', robotsTxt({ closed: true }));
		files.set('sitemap.xml', sitemapXml([]));
		return { files, counts: { categories: 0, threads: 0, urls: 0 } };
	}
	const s = forum.settings;
	const locale = s.locale;
	const words = STRINGS[locale];
	/** @type {SiteInput} */
	const site = {
		origin: o.origin,
		name: pickText(s.name, locale),
		tagline: pickText(s.tagline, locale),
		locale,
		image: o.image
	};
	const home = { name: site.name, url: '/' };
	const names = forum.names;
	/** @param {string} user */
	const person = (user) => ({ shortname: user, name: names.get(user) ?? '' });
	/** @param {string} user */
	const byline = (user) => link(userPagePath(user), names.get(user) || user);
	/** @param {string} key */
	const catOf = (key) => forum.publicCategories.find((c) => c.key === key);
	/** @param {Category} c */
	const catName = (c) => pickText(c.name, locale) || c.key;
	/** @param {Category} c */
	const trailOf = (c) => [
		home,
		...[...parentsOf(c, forum.categories), c].map((x) => ({
			name: catName(x),
			url: categoryPagePath(x.key)
		}))
	];
	/** @param {Thread} t @param {boolean} withCategory */
	const threadItem = (t, withCategory) => {
		const c = catOf(t.category);
		return (
			'<li>' +
			link(threadPath(t.category, t.shortname), t.title) +
			(withCategory && c ? ` · ${link(categoryPagePath(c.key), catName(c))}` : '') +
			` · ${byline(t.owner)} · ${time(t.created)} · ${escapeHtml(words.replies)}: ${t.replies}` +
			'</li>'
		);
	};
	/** @param {Thread[]} list @param {boolean} withCategory */
	const threadList = (list, withCategory) =>
		list.length ? `<ul>${list.map((t) => threadItem(t, withCategory)).join('')}</ul>` : '';
	/** @type {{ loc: string, lastmod?: Date | null }[]} */
	const urls = [];

	// the home page
	const newest = [...forum.threads]
		.sort((a, b) => b.created.getTime() - a.created.getTime())
		.slice(0, HOME_THREADS);
	const homeBody =
		`<h1>${escapeHtml(site.name)}</h1>` +
		(site.tagline ? `<p>${escapeHtml(site.tagline)}</p>` : '') +
		(forum.publicCategories.length
			? `<h2>${escapeHtml(words.categories)}</h2><ul>` +
				forum.publicCategories
					.map((c) => {
						const d = pickText(c.description, locale);
						return `<li>${link(categoryPagePath(c.key), catName(c))}${d ? ` · ${escapeHtml(d)}` : ''}</li>`;
					})
					.join('') +
				'</ul>'
			: '') +
		(newest.length ? `<h2>${escapeHtml(words.latest)}</h2>${threadList(newest, true)}` : '');
	files.set('index.html', snapshotHtml(o.indexHtml, homeHead(site, { index: true }), homeBody));
	urls.push({ loc: absoluteUrl(o.origin, '/'), lastmod: latest(forum.threads.map(activity)) });

	// each category
	for (const c of forum.publicCategories) {
		const own = forum.threads.filter((t) => t.category === c.key);
		const subs = forum.publicCategories.filter((x) => x.parent === c.key && x.key !== c.key);
		const description = pickText(c.description, locale);
		const body =
			trailHtml(trailOf(c).slice(0, -1)) +
			`<h1>${escapeHtml(catName(c))}</h1>` +
			(description ? `<p>${escapeHtml(description)}</p>` : '') +
			(subs.length
				? `<ul>${subs.map((x) => `<li>${link(categoryPagePath(x.key), catName(x))}</li>`).join('')}</ul>`
				: '') +
			threadList(own.slice(0, CATEGORY_THREADS), false);
		const head = categoryHead(site, {
			category: categoryInput(c, locale),
			parents: parentsOf(c, forum.categories).map((x) => categoryInput(x, locale)),
			index: true
		});
		files.set(`c/${c.key}/index.html`, snapshotHtml(o.indexHtml, head, body));
		urls.push({
			loc: absoluteUrl(o.origin, categoryPagePath(c.key)),
			lastmod: latest(own.map(activity))
		});
	}

	// each thread
	for (const t of forum.threads) {
		const c = catOf(t.category);
		if (!c) continue;
		const replies = forum.replies.get(threadFolder(t)) ?? [];
		const head = threadHead(site, {
			category: categoryInput(c, locale),
			parents: parentsOf(c, forum.categories).map((x) => categoryInput(x, locale)),
			thread: {
				category: t.category,
				shortname: t.shortname,
				title: t.title,
				body: t.body,
				author: person(t.owner),
				published: t.created.toISOString(),
				modified: t.edited?.toISOString(),
				comments: t.replies,
				tags: t.tags
			},
			comments: replies.map((r) => ({
				shortname: r.shortname,
				text: excerptOf(r.body, 500),
				author: person(r.owner),
				published: r.created.toISOString()
			})),
			index: true
		});
		const body =
			trailHtml(trailOf(c)) +
			'<article>' +
			`<h1>${escapeHtml(t.title)}</h1>` +
			`<p>${byline(t.owner)} · ${time(t.created)}</p>` +
			postHtml(t.body) +
			'</article>' +
			(t.replies
				? `<section><h2>${escapeHtml(words.replies)} (${t.replies})</h2>` +
					replies
						.map(
							(r) =>
								`<article id="${escapeHtml(r.shortname)}"><p>${byline(r.owner)} · ${time(r.created)}</p>${postHtml(r.body)}</article>`
						)
						.join('') +
					'</section>'
				: '');
		files.set(`t/${t.category}/${t.shortname}/index.html`, snapshotHtml(o.indexHtml, head, body));
		urls.push({
			loc: absoluteUrl(o.origin, threadPath(t.category, t.shortname)),
			lastmod: activity(t)
		});
	}

	files.set('sitemap.xml', sitemapXml(urls));
	files.set('robots.txt', robotsTxt({ sitemap: sitemapUrl }));
	return {
		files,
		counts: {
			categories: forum.publicCategories.length,
			threads: forum.threads.length,
			urls: urls.length
		}
	};
}
