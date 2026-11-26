// @ts-check
/**
 * The generator's and `montada-serve`'s HTML, sitemap and robots.txt builder: renders each public
 * page (home, Rules/About, categories & pagination, threads & pagination with nested side replies,
 * Q&A, events, tags, and 404 shell), RSS feeds (feed.mjs), sitemap / sitemap index, IndexNow key
 * file, and robots.txt.
 *
 * A snapshot is the app's built index.html with the page's head (head.mjs, shared with the app)
 * and the page's readable text in `<div id="seo-snapshot">`, after SvelteKit's body div: crawlers
 * that don't run JavaScript read it, and the app drops it as it starts (src/lib/seo/snapshot.ts).
 * Everything an author wrote is escaped text: never their HTML.
 */
import {
	COMMENT_TEXT_MAX,
	FORUM_PAGE_KEYS,
	absoluteUrl,
	categoryHead,
	categoryPagePath,
	escapeHtml,
	eventsHead,
	eventsPagePath,
	excerptOf,
	extractPostImages,
	forumPageHead,
	forumPagePath,
	homeHead,
	isSafeTag,
	markdownRichBlocks,
	pageHead,
	pickText,
	renderHead,
	repliesPerPage,
	robotsTxt,
	tagHead,
	tagPagePath,
	threadHead,
	threadPagePath,
	threadPath,
	userPagePath,
	visitorCanRead
} from './head.mjs';
import { buildFeeds } from './feed.mjs';
import { threadFolder } from './forum.mjs';

/** @typedef {import('./forum.mjs').Forum} Forum */
/** @typedef {import('./forum.mjs').Settings} Settings */
/** @typedef {import('./forum.mjs').Category} Category */
/** @typedef {import('./forum.mjs').Thread} Thread */
/** @typedef {import('./forum.mjs').Reply} Reply */
/** @typedef {import('./head.mjs').HeadModel} HeadModel */
/** @typedef {import('./head.mjs').SiteInput} SiteInput */
/** @typedef {import('./head.mjs').CategoryInput} CategoryInput */
/** @typedef {import('./head.mjs').CommentInput} CommentInput */
/** @typedef {import('./head.mjs').ImageResolveOptions} ImageResolveOptions */
/** @typedef {import('./head.mjs').Locale} Locale */
/** @typedef {import('./head.mjs').ForumPageKey} ForumPageKey */

/** The id the app looks for (src/lib/seo/snapshot.ts SNAPSHOT_ID). */
export const SNAPSHOT_ID = 'seo-snapshot';

/**
 * The few core words a snapshot shows, checked against the app's own i18n in parity.test.ts
 * (shell.categories, shell.list_latest, lists.col_replies, sitepages.rules_title,
 * sitepages.about_title).
 */
export const STRINGS = Object.freeze({
	en: {
		categories: 'Categories',
		latest: 'Latest',
		replies: 'Replies',
		rules: 'Forum rules',
		about: 'About this forum'
	},
	ar: {
		categories: 'الأقسام',
		latest: 'الأحدث',
		replies: 'الردود',
		rules: 'قواعد المنتدى',
		about: 'عن المنتدى'
	}
});

/** Additional localized labels used by snapshots (pagination, events, tags, Q&A, 404). */
export const PAGE_STRINGS = Object.freeze({
	en: {
		events: 'Events',
		pagination: 'Pagination',
		prev: 'Previous',
		next: 'Next',
		page: 'Page',
		openingPost: 'Read opening post',
		acceptedAnswer: 'Accepted answer',
		notFound: 'Page not found',
		repliesInSide: 'Replies'
	},
	ar: {
		events: 'الفعاليات',
		pagination: 'التنقل بين الصفحات',
		prev: 'السابق',
		next: 'التالي',
		page: 'صفحة',
		openingPost: 'قراءة الموضوع الأصلي',
		acceptedAnswer: 'الإجابة المقبولة',
		notFound: 'الصفحة غير موجودة',
		repliesInSide: 'الردود'
	}
});

/** Threads the home page's snapshot lists (the newest). */
export const HOME_THREADS = 30;
/** Threads a category's page lists (pinned, then the newest). */
export const CATEGORY_THREADS = 30;
/** Above this total URL count, `/sitemap.xml` switches to a `<sitemapindex>`. */
export const SITEMAP_INLINE_MAX = 5_000;
/** Maximum URLs per sitemap chunk file (Sitemaps 0.9 spec). */
export const SITEMAP_CHUNK_MAX = 50_000;

/** Readable before the app's styles apply to anything: the snapshot shows until the app starts. */
const STYLE =
	'<style data-seo>' +
	`#${SNAPSHOT_ID}{max-width:48rem;margin:0 auto;padding:1rem;line-height:1.6}` +
	`#${SNAPSHOT_ID} h1{font-size:1.5rem;font-weight:600;margin:.75rem 0}` +
	`#${SNAPSHOT_ID} h2{font-size:1.125rem;font-weight:600;margin:1.5rem 0 .5rem}` +
	`#${SNAPSHOT_ID} p,#${SNAPSHOT_ID} li,#${SNAPSHOT_ID} pre{margin:.5rem 0}` +
	`#${SNAPSHOT_ID} pre{white-space:pre-wrap;overflow-wrap:anywhere}` +
	`#${SNAPSHOT_ID} a{text-decoration:underline}` +
	`#${SNAPSHOT_ID} nav ol,#${SNAPSHOT_ID} nav ul{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0}` +
	`#${SNAPSHOT_ID} article{margin:1rem 0}` +
	`#${SNAPSHOT_ID} .seo-side-replies{margin-inline-start:1.5rem;padding-inline-start:1rem;border-inline-start:2px solid #ccc}` +
	`#${SNAPSHOT_ID} figure{margin:.75rem 0}#${SNAPSHOT_ID} img{max-width:100%;height:auto}` +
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

/** @typedef {{ loc: string, lastmod?: Date | null }} SitemapEntry */

/**
 * @param {SitemapEntry[]} urls absolute, percent-encoded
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

/**
 * Sitemaps 0.9 `<sitemapindex>` referencing modular chunk files.
 * @param {SitemapEntry[]} sitemaps
 */
export function sitemapIndexXml(sitemaps) {
	const rows = sitemaps.map(
		(s) =>
			`\t<sitemap><loc>${escapeHtml(s.loc)}</loc>` +
			(s.lastmod ? `<lastmod>${s.lastmod.toISOString()}</lastmod>` : '') +
			'</sitemap>'
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...rows,
		'</sitemapindex>',
		''
	].join('\n');
}

/**
 * Builds either a single `sitemap.xml` (≤ `inlineMax` URLs) or a `<sitemapindex>` + chunk files
 * (`sitemaps/core.xml`, `sitemaps/categories.xml`, `sitemaps/threads-1.xml`, …, `sitemaps/tags.xml`).
 * @param {string} origin
 * @param {{ core: SitemapEntry[], categories: SitemapEntry[], threads: SitemapEntry[], tags: SitemapEntry[] }} groups
 * @param {{ inlineMax?: number, chunkMax?: number }} [o]
 * @returns {{ files: Map<string, string>, totalUrls: number, split: boolean }}
 */
export function buildSitemaps(origin, groups, o = {}) {
	const inlineMax = o.inlineMax ?? SITEMAP_INLINE_MAX;
	const chunkMax = Math.max(1, Math.min(o.chunkMax ?? SITEMAP_CHUNK_MAX, SITEMAP_CHUNK_MAX));
	const all = [...groups.core, ...groups.categories, ...groups.threads, ...groups.tags];
	/** @type {Map<string, string>} */
	const files = new Map();
	if (all.length <= inlineMax) {
		files.set('sitemap.xml', sitemapXml(all));
		return { files, totalUrls: all.length, split: false };
	}
	/** @type {SitemapEntry[]} */
	const index = [];
	/** @param {string} name @param {SitemapEntry[]} list */
	const addPart = (name, list) => {
		if (!list.length) return;
		const path = `sitemaps/${name}.xml`;
		files.set(path, sitemapXml(list));
		index.push({
			loc: absoluteUrl(origin, `/${path}`),
			lastmod: latest(list.map((u) => u.lastmod))
		});
	};
	addPart('core', groups.core);
	addPart('categories', groups.categories);
	for (let i = 0; i < groups.threads.length; i += chunkMax) {
		const n = Math.floor(i / chunkMax) + 1;
		addPart(`threads-${n}`, groups.threads.slice(i, i + chunkMax));
	}
	addPart('tags', groups.tags);
	files.set('sitemap.xml', sitemapIndexXml(index));
	return { files, totalUrls: all.length, split: true };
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

/**
 * A post's Markdown as escaped paragraphs, code blocks, and verified public uploaded images.
 * @param {string} md
 * @param {ImageResolveOptions} [imageOpts]
 */
export function postHtml(md, imageOpts) {
	return markdownRichBlocks(md, imageOpts)
		.map((b) => {
			if (b.image) {
				return `<figure><img src="${escapeHtml(b.image.url)}" alt="${escapeHtml(b.image.alt)}" loading="lazy" /></figure>`;
			}
			return b.code ? `<pre>${escapeHtml(b.text)}</pre>` : `<p>${escapeHtml(b.text)}</p>`;
		})
		.join('');
}

/** @param {{ name: string, url: string }[]} items */
function trailHtml(items) {
	return `<nav><ol>${items.map((c) => `<li>${link(c.url, c.name)}</li>`).join('')}</ol></nav>`;
}

/**
 * Semantic `<nav aria-label="Pagination">` with Prev / page numbers / Next links.
 * @param {{ page: number, totalPages: number, hrefOf: (n: number) => string, locale: Locale }} o
 */
export function paginationHtml(o) {
	if (o.totalPages <= 1) return '';
	const w = PAGE_STRINGS[o.locale];
	/** @type {string[]} */
	const items = [];
	if (o.page > 1) items.push(`<li>${link(o.hrefOf(o.page - 1), w.prev)}</li>`);
	// compact window: first, current +/- 2, last
	const nums = new Set([1, o.totalPages]);
	for (let p = Math.max(1, o.page - 2); p <= Math.min(o.totalPages, o.page + 2); p++) nums.add(p);
	const sorted = [...nums].sort((a, b) => a - b);
	for (const p of sorted) {
		if (p === o.page) {
			items.push(`<li><span aria-current="page">${w.page} ${p}</span></li>`);
		} else {
			items.push(`<li>${link(o.hrefOf(p), String(p))}</li>`);
		}
	}
	if (o.page < o.totalPages) items.push(`<li>${link(o.hrefOf(o.page + 1), w.next)}</li>`);
	return `<nav aria-label="${escapeHtml(w.pagination)}"><ul>${items.join('')}</ul></nav>`;
}

/**
 * Builds the shared `SiteInput` from forum settings and host options.
 * @param {Settings} settings
 * @param {{ origin: string, image?: string | null, socialImage?: string | null }} o
 * @returns {SiteInput}
 */
export function buildSiteInput(settings, o) {
	const locale = settings.locale;
	return {
		origin: o.origin,
		name: pickText(settings.name, locale),
		tagline: pickText(settings.tagline, locale),
		locale,
		image: o.image ?? null,
		socialImage: o.socialImage ?? null,
		verification: settings.seo?.verification ?? null
	};
}

/**
 * Builds the `CommentInput` structure for JSON-LD from a `Reply` and its nested side replies.
 * @param {Reply} r
 * @param {Map<string, string>} names
 * @param {Reply[]} [sides]
 * @returns {CommentInput}
 */
function toCommentInput(r, names, sides = []) {
	return {
		shortname: r.shortname,
		text: excerptOf(r.body, COMMENT_TEXT_MAX),
		author: { shortname: r.owner, name: names.get(r.owner) ?? '' },
		published: r.created.toISOString(),
		...(r.edited ? { modified: r.edited.toISOString() } : {}),
		...(sides.length ? { comments: sides.map((s) => toCommentInput(s, names)) } : {})
	};
}

/**
 * Renders one reply article (with anchor link + nested side replies if any).
 * @param {Reply} r
 * @param {Map<string, string>} names
 * @param {Reply[]} sides
 * @param {ImageResolveOptions | undefined} imageOpts
 * @param {boolean} isAccepted
 * @param {Locale} locale
 */
function replyArticleHtml(r, names, sides, imageOpts, isAccepted, locale) {
	const byline = link(userPagePath(r.owner), names.get(r.owner) || r.owner);
	const badge = isAccepted
		? ` · <strong>${escapeHtml(PAGE_STRINGS[locale].acceptedAnswer)}</strong>`
		: '';
	const sideHtml = sides.length
		? '<div class="seo-side-replies">' +
			sides
				.map((s) => {
					const sBy = link(userPagePath(s.owner), names.get(s.owner) || s.owner);
					return (
						`<article id="${escapeHtml(s.shortname)}">` +
						`<p><a href="#${escapeHtml(s.shortname)}">#</a> · ${sBy} · ${time(s.created)}</p>` +
						postHtml(s.body, imageOpts) +
						'</article>'
					);
				})
				.join('') +
			'</div>'
		: '';
	return (
		`<article id="${escapeHtml(r.shortname)}">` +
		`<p><a href="#${escapeHtml(r.shortname)}">#</a> · ${byline} · ${time(r.created)}${badge}</p>` +
		postHtml(r.body, imageOpts) +
		sideHtml +
		'</article>'
	);
}

/**
 * Renders a thread list `<ul>`.
 * @param {Thread[]} list
 * @param {{ publicCategories: Category[], names: Map<string, string>, locale: Locale, withCategory: boolean }} o
 */
function renderThreadList(list, o) {
	if (!list.length) return '';
	const words = STRINGS[o.locale];
	const catOf = (/** @type {string} */ k) => o.publicCategories.find((c) => c.key === k);
	const catName = (/** @type {Category} */ c) => pickText(c.name, o.locale) || c.key;
	return (
		'<ul>' +
		list
			.map((t) => {
				const c = catOf(t.category);
				const by = link(userPagePath(t.owner), o.names.get(t.owner) || t.owner);
				return (
					'<li>' +
					link(threadPath(t.category, t.shortname), t.title) +
					(o.withCategory && c ? ` · ${link(categoryPagePath(c.key), catName(c))}` : '') +
					` · ${by} · ${time(t.created)} · ${escapeHtml(words.replies)}: ${t.replies}` +
					'</li>'
				);
			})
			.join('') +
		'</ul>'
	);
}

/**
 * Renders the home page HTML snapshot.
 * @param {{ settings: Settings, publicCategories: Category[], newest: Thread[], names: Map<string, string>, site: SiteInput, indexHtml: string, feed?: boolean }} o
 */
export function renderHomePage(o) {
	const locale = o.site.locale;
	const words = STRINGS[locale];
	const catName = (/** @type {Category} */ c) => pickText(c.name, locale) || c.key;
	const homeBody =
		`<h1>${escapeHtml(o.site.name)}</h1>` +
		(o.site.tagline ? `<p>${escapeHtml(o.site.tagline)}</p>` : '') +
		(o.publicCategories.length
			? `<h2>${escapeHtml(words.categories)}</h2><ul>` +
				o.publicCategories
					.map((c) => {
						const d = pickText(c.description, locale);
						return `<li>${link(categoryPagePath(c.key), catName(c))}${d ? ` · ${escapeHtml(d)}` : ''}</li>`;
					})
					.join('') +
				'</ul>'
			: '') +
		(o.newest.length
			? `<h2>${escapeHtml(words.latest)}</h2>` +
				renderThreadList(o.newest, {
					publicCategories: o.publicCategories,
					names: o.names,
					locale,
					withCategory: true
				})
			: '');
	const head = homeHead(o.site, { index: true, feed: o.feed ?? true });
	return snapshotHtml(o.indexHtml, head, homeBody);
}

/**
 * Renders a Rules or About forum page HTML snapshot.
 * @param {{ key: ForumPageKey, text: string, site: SiteInput, indexHtml: string, imageOpts?: ImageResolveOptions }} o
 */
export function renderForumPage(o) {
	const locale = o.site.locale;
	const title = STRINGS[locale][o.key];
	const head = forumPageHead(o.site, { key: o.key, title, text: o.text, index: true });
	const body =
		trailHtml([{ name: o.site.name, url: '/' }]) +
		`<article><h1>${escapeHtml(title)}</h1>${postHtml(o.text, o.imageOpts)}</article>`;
	return snapshotHtml(o.indexHtml, head, body);
}

/**
 * Renders a category page (page 1 or `?page=N`) HTML snapshot.
 * @param {{ category: Category, categories: Category[], publicCategories: Category[], threads: Thread[], names: Map<string, string>, page: number, totalPages: number, site: SiteInput, indexHtml: string, feed?: boolean }} o
 */
export function renderCategoryPage(o) {
	const c = o.category;
	const locale = o.site.locale;
	const catName = (/** @type {Category} */ x) => pickText(x.name, locale) || x.key;
	const home = { name: o.site.name, url: '/' };
	const parents = parentsOf(c, o.categories);
	const trail = [home, ...parents.map((x) => ({ name: catName(x), url: categoryPagePath(x.key) }))];
	const subs =
		o.page === 1 ? o.publicCategories.filter((x) => x.parent === c.key && x.key !== c.key) : [];
	const description = pickText(c.description, locale);
	const body =
		trailHtml(trail) +
		`<h1>${escapeHtml(catName(c))}</h1>` +
		(description ? `<p>${escapeHtml(description)}</p>` : '') +
		(subs.length
			? `<ul>${subs.map((x) => `<li>${link(categoryPagePath(x.key), catName(x))}</li>`).join('')}</ul>`
			: '') +
		renderThreadList(o.threads, {
			publicCategories: o.publicCategories,
			names: o.names,
			locale,
			withCategory: false
		}) +
		paginationHtml({
			page: o.page,
			totalPages: o.totalPages,
			hrefOf: (p) => categoryPagePath(c.key, p),
			locale
		});
	const head = categoryHead(o.site, {
		category: categoryInput(c, locale),
		parents: parents.map((x) => categoryInput(x, locale)),
		index: true,
		feed: o.feed ?? true,
		page: o.page,
		items: o.threads.map((t) => ({
			name: t.title,
			url: absoluteUrl(o.site.origin, threadPath(t.category, t.shortname))
		}))
	});
	return snapshotHtml(o.indexHtml, head, body);
}

/**
 * Renders one page of a public thread (page 1 with full opening post, page 2+ with heading +
 * link back to page 1 + that page's replies & side replies).
 * @param {{ thread: Thread, category: Category, categories: Category[], replies: Reply[], sideReplies: Map<string, Reply[]>, acceptedReply?: Reply | null, names: Map<string, string>, page: number, totalPages: number, site: SiteInput, indexHtml: string, imageOpts?: ImageResolveOptions }} o
 */
export function renderThreadPage(o) {
	const t = o.thread;
	const c = o.category;
	const locale = o.site.locale;
	const words = STRINGS[locale];
	const extra = PAGE_STRINGS[locale];
	const catName = (/** @type {Category} */ x) => pickText(x.name, locale) || x.key;
	const home = { name: o.site.name, url: '/' };
	const parents = parentsOf(c, o.categories);
	const trail = [
		home,
		...[...parents, c].map((x) => ({ name: catName(x), url: categoryPagePath(x.key) }))
	];
	const byline = (/** @type {string} */ user) =>
		link(userPagePath(user), o.names.get(user) || user);

	const images = extractPostImages(t.body, o.imageOpts).map((img) => img.url);
	const comments = o.replies.map((r) =>
		toCommentInput(r, o.names, o.sideReplies.get(r.shortname) ?? [])
	);
	const acceptedInput =
		t.qa && o.acceptedReply
			? toCommentInput(o.acceptedReply, o.names, o.sideReplies.get(o.acceptedReply.shortname) ?? [])
			: null;

	const head = threadHead(o.site, {
		category: categoryInput(c, locale),
		parents: parents.map((x) => categoryInput(x, locale)),
		thread: {
			category: t.category,
			shortname: t.shortname,
			title: t.title,
			body: t.body,
			author: { shortname: t.owner, name: o.names.get(t.owner) ?? '' },
			published: t.created.toISOString(),
			modified: t.edited?.toISOString(),
			comments: t.replies,
			tags: t.tags,
			qa: t.qa,
			acceptedReply: acceptedInput,
			event: t.event,
			images,
			locale
		},
		comments,
		index: true,
		page: o.page
	});

	const eventHtml = t.event
		? `<p><time datetime="${new Date(t.event.start).toISOString()}">${new Date(t.event.start).toISOString().slice(0, 16).replace('T', ' ')} UTC</time>` +
			(t.event.location ? ` · ${escapeHtml(t.event.location)}` : '') +
			'</p>'
		: '';

	const openingHtml =
		o.page === 1
			? '<article>' +
				`<h1>${escapeHtml(t.title)}</h1>` +
				`<p>${byline(t.owner)} · ${time(t.created)}</p>` +
				eventHtml +
				postHtml(t.body, o.imageOpts) +
				'</article>'
			: '<header>' +
				`<h1>${escapeHtml(t.title)}</h1>` +
				`<p>${link(threadPath(t.category, t.shortname), extra.openingPost)}</p>` +
				'</header>';

	const repliesSection =
		o.replies.length || t.replies
			? `<section><h2>${escapeHtml(words.replies)} (${t.replies})</h2>` +
				o.replies
					.map((r) =>
						replyArticleHtml(
							r,
							o.names,
							o.sideReplies.get(r.shortname) ?? [],
							o.imageOpts,
							t.qa && t.acceptedReply === r.shortname,
							locale
						)
					)
					.join('') +
				'</section>'
			: '';

	const navHtml = paginationHtml({
		page: o.page,
		totalPages: o.totalPages,
		hrefOf: (p) => threadPagePath(t.category, t.shortname, p),
		locale
	});

	return snapshotHtml(o.indexHtml, head, trailHtml(trail) + openingHtml + repliesSection + navHtml);
}

/**
 * Renders a tag page (`/tag/<tag>`). Below threshold tags emit `noindex, follow`.
 * @param {{ tag: string, threads: Thread[], publicCategories: Category[], names: Map<string, string>, index: boolean, site: SiteInput, indexHtml: string }} o
 */
export function renderTagPage(o) {
	const locale = o.site.locale;
	const title = `#${o.tag}`;
	const head = tagHead(o.site, {
		tag: o.tag,
		title,
		index: o.index,
		robots: o.index ? undefined : 'noindex, follow',
		items: o.threads.map((t) => ({
			name: t.title,
			url: absoluteUrl(o.site.origin, threadPath(t.category, t.shortname))
		}))
	});
	const body =
		trailHtml([{ name: o.site.name, url: '/' }]) +
		`<h1>${escapeHtml(title)}</h1>` +
		renderThreadList(o.threads, {
			publicCategories: o.publicCategories,
			names: o.names,
			locale,
			withCategory: true
		});
	return snapshotHtml(o.indexHtml, head, body);
}

/**
 * Renders the public events page (`/events`).
 * @param {{ threads: Thread[], publicCategories: Category[], names: Map<string, string>, site: SiteInput, indexHtml: string }} o
 */
export function renderEventsPage(o) {
	const locale = o.site.locale;
	const title = PAGE_STRINGS[locale].events;
	const head = eventsHead(o.site, {
		title,
		index: true,
		items: o.threads.map((t) => ({
			name: t.title,
			url: absoluteUrl(o.site.origin, threadPath(t.category, t.shortname))
		}))
	});
	const listHtml = o.threads.length
		? '<ul>' +
			o.threads
				.map((t) => {
					const e = t.event;
					const when = e ? ` · ${time(new Date(e.start))}` : '';
					const where = e?.location ? ` · ${escapeHtml(e.location)}` : '';
					return `<li>${link(threadPath(t.category, t.shortname), t.title)}${when}${where}</li>`;
				})
				.join('') +
			'</ul>'
		: '';
	const body =
		trailHtml([{ name: o.site.name, url: '/' }]) + `<h1>${escapeHtml(title)}</h1>` + listHtml;
	return snapshotHtml(o.indexHtml, head, body);
}

/**
 * Renders a `noindex` 404 shell (keeps the SPA intact so humans see the friendly Not Found view,
 * while HTTP servers like `montada-serve` send status 404).
 * @param {{ site: SiteInput, indexHtml: string, path: string }} o
 */
export function renderNotFoundPage(o) {
	const title = PAGE_STRINGS[o.site.locale].notFound;
	const head = pageHead(o.site, { path: o.path, titleParts: [title], index: false });
	const body = `<h1>${escapeHtml(title)}</h1><p>${link('/', o.site.name)}</p>`;
	return snapshotHtml(o.indexHtml, head, body);
}

/**
 * @typedef {object} OutputOptions
 * @property {string} origin
 * @property {string} indexHtml the app's built index.html
 * @property {string | null} image the forum's icon or logo, absolute, or null
 * @property {string | null} [socialImage] custom social card image, absolute, or null
 * @property {string | null} [publicDmartUrl] public DMART base URL for resolving post images
 * @property {string | null} [space] forum space for verifying post images
 * @property {number} [sitemapInlineMax] override split threshold (tests)
 * @property {number} [sitemapChunkMax] override chunk size (tests)
 */

/**
 * @typedef {object} Output
 * @property {Map<string, string>} files by path inside the output folder
 * @property {{ categories: number, threads: number, urls: number, feeds: number }} counts
 */

/**
 * Every file of one static snapshot run.
 * @param {Forum} forum
 * @param {OutputOptions} o
 * @returns {Output}
 */
export function buildOutput(forum, o) {
	/** @type {Map<string, string>} */
	const files = new Map();
	const origin = forum.settings.seo?.public_url || o.origin;
	const sitemapUrl = absoluteUrl(origin, '/sitemap.xml');
	if (forum.closed) {
		files.set('robots.txt', robotsTxt({ closed: true }));
		files.set('sitemap.xml', sitemapXml([]));
		return { files, counts: { categories: 0, threads: 0, urls: 0, feeds: 0 } };
	}
	const s = forum.settings;
	const site = buildSiteInput(s, {
		origin,
		image: o.image,
		socialImage: o.socialImage ?? null
	});
	/** @type {ImageResolveOptions | undefined} */
	const imageOpts =
		o.publicDmartUrl || origin
			? { publicDmartUrl: o.publicDmartUrl ?? null, origin, space: o.space ?? null }
			: undefined;

	const catOf = (/** @type {string} */ key) => forum.publicCategories.find((c) => c.key === key);
	const pageSize = repliesPerPage(s);

	/** @type {{ core: SitemapEntry[], categories: SitemapEntry[], threads: SitemapEntry[], tags: SitemapEntry[] }} */
	const groups = { core: [], categories: [], threads: [], tags: [] };

	// 1. Home page
	const newest = [...forum.threads]
		.sort((a, b) => b.created.getTime() - a.created.getTime())
		.slice(0, HOME_THREADS);
	files.set(
		'index.html',
		renderHomePage({
			settings: s,
			publicCategories: forum.publicCategories,
			newest,
			names: forum.names,
			site,
			indexHtml: o.indexHtml,
			feed: true
		})
	);
	groups.core.push({ loc: absoluteUrl(origin, '/'), lastmod: latest(forum.threads.map(activity)) });

	// 2. Rules and About pages
	for (const key of FORUM_PAGE_KEYS) {
		const text = forum.pages[key];
		if (!s.pages[key] || !text.trim()) continue;
		files.set(
			`${key}/index.html`,
			renderForumPage({ key, text, site, indexHtml: o.indexHtml, imageOpts })
		);
		groups.core.push({
			loc: absoluteUrl(origin, forumPagePath(key)),
			lastmod: forum.pages.updated
		});
	}

	// 3. Events page (when features.events is enabled)
	if (s.eventsEnabled) {
		const now = Date.now();
		const evThreads = forum.threads.filter((t) => t.event !== null);
		const upcoming = evThreads
			.filter((t) => /** @type {NonNullable<Thread['event']>} */ (t.event).until >= now)
			.sort(
				(a, b) =>
					/** @type {NonNullable<Thread['event']>} */ (a.event).start -
					/** @type {NonNullable<Thread['event']>} */ (b.event).start
			);
		const past = evThreads
			.filter((t) => /** @type {NonNullable<Thread['event']>} */ (t.event).until < now)
			.sort(
				(a, b) =>
					/** @type {NonNullable<Thread['event']>} */ (b.event).start -
					/** @type {NonNullable<Thread['event']>} */ (a.event).start
			);
		const ordered = [...upcoming, ...past].slice(0, 50);
		files.set(
			'events/index.html',
			renderEventsPage({
				threads: ordered,
				publicCategories: forum.publicCategories,
				names: forum.names,
				site,
				indexHtml: o.indexHtml
			})
		);
		groups.core.push({
			loc: absoluteUrl(origin, eventsPagePath()),
			lastmod: latest(ordered.map(activity))
		});
	}

	// 4. Categories (paginated, CATEGORY_THREADS per page)
	for (const c of forum.publicCategories) {
		const own = forum.threads.filter((t) => t.category === c.key);
		const totalPages = Math.max(1, Math.ceil(own.length / CATEGORY_THREADS));
		for (let p = 1; p <= totalPages; p++) {
			const slice = own.slice((p - 1) * CATEGORY_THREADS, p * CATEGORY_THREADS);
			const filePath = p === 1 ? `c/${c.key}/index.html` : `c/${c.key}/page-${p}/index.html`;
			files.set(
				filePath,
				renderCategoryPage({
					category: c,
					categories: forum.categories,
					publicCategories: forum.publicCategories,
					threads: slice,
					names: forum.names,
					page: p,
					totalPages,
					site,
					indexHtml: o.indexHtml,
					feed: true
				})
			);
			groups.categories.push({
				loc: absoluteUrl(origin, categoryPagePath(c.key, p)),
				lastmod: latest(slice.map(activity))
			});
		}
	}

	// 5. Threads (paginated at repliesPerPage(settings), with nested side replies)
	for (const t of forum.threads) {
		const c = catOf(t.category);
		if (!c) continue;
		const folder = threadFolder(t);
		const allReplies = forum.replies.get(folder) ?? [];
		const allSides = forum.sideReplies?.get(folder) ?? new Map();
		const acceptedReply = forum.acceptedReplies?.get(folder) ?? null;
		const totalPages = Math.max(1, Math.ceil(allReplies.length / pageSize));
		for (let p = 1; p <= totalPages; p++) {
			const slice = allReplies.slice((p - 1) * pageSize, p * pageSize);
			const filePath =
				p === 1
					? `t/${t.category}/${t.shortname}/index.html`
					: `t/${t.category}/${t.shortname}/page-${p}/index.html`;
			files.set(
				filePath,
				renderThreadPage({
					thread: t,
					category: c,
					categories: forum.categories,
					replies: slice,
					sideReplies: allSides,
					acceptedReply,
					names: forum.names,
					page: p,
					totalPages,
					site,
					indexHtml: o.indexHtml,
					imageOpts
				})
			);
			const pageDates =
				p === 1
					? [activity(t)]
					: slice.flatMap((r) => [
							r.created,
							r.edited,
							...(allSides.get(r.shortname) ?? []).flatMap((/** @type {Reply} */ sr) => [
								sr.created,
								sr.edited
							])
						]);
			groups.threads.push({
				loc: absoluteUrl(origin, threadPagePath(t.category, t.shortname, p)),
				lastmod: latest(pageDates) ?? activity(t)
			});
		}
	}

	// 6. Tag pages (only when index_tags is enabled and count >= tag_min_threads)
	if (s.seo?.index_tags !== false) {
		const minThreads = s.seo?.tag_min_threads ?? 2;
		/** @type {Map<string, Thread[]>} */
		const byTag = new Map();
		for (const t of forum.threads) {
			for (const tag of t.tags) {
				if (!isSafeTag(tag)) continue;
				const list = byTag.get(tag) ?? [];
				list.push(t);
				byTag.set(tag, list);
			}
		}
		for (const [tag, list] of byTag) {
			if (list.length < minThreads) continue;
			const sorted = [...list].sort((a, b) => b.created.getTime() - a.created.getTime());
			files.set(
				`tag/${tag}/index.html`,
				renderTagPage({
					tag,
					threads: sorted.slice(0, 50),
					publicCategories: forum.publicCategories,
					names: forum.names,
					index: true,
					site,
					indexHtml: o.indexHtml
				})
			);
			groups.tags.push({
				loc: absoluteUrl(origin, tagPagePath(tag)),
				lastmod: latest(sorted.map(activity))
			});
		}
	}

	// 7. IndexNow key file
	if (s.seo?.indexnow?.enabled && s.seo.indexnow.key) {
		files.set(`${s.seo.indexnow.key}.txt`, s.seo.indexnow.key + '\n');
	}

	// 8. Feeds, Sitemaps, robots.txt
	const feeds = buildFeeds(forum, { origin });
	for (const [path, xml] of feeds) files.set(path, xml);
	const sitemaps = buildSitemaps(origin, groups, {
		inlineMax: o.sitemapInlineMax,
		chunkMax: o.sitemapChunkMax
	});
	for (const [path, xml] of sitemaps.files) files.set(path, xml);
	files.set(
		'robots.txt',
		robotsTxt({
			sitemap: sitemapUrl,
			aiCrawlers: s.seo?.ai_crawlers,
			customRobots: s.seo?.custom_robots
		})
	);
	return {
		files,
		counts: {
			categories: forum.publicCategories.length,
			threads: forum.threads.length,
			urls: sitemaps.totalUrls,
			feeds: feeds.size
		}
	};
}
