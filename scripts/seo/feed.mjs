// @ts-check
/**
 * The forum's RSS 2.0 feeds, made from what the generator already read (forum.mjs), with no
 * request of their own: `feed.xml`, the newest public threads, and `c/<key>/feed.xml` for each
 * public category (an empty one too, so the app's link to it never misses), its newest threads.
 * Nothing while the forum requires sign-in. An item is a thread: its title, its address (also its
 * permanent guid), its date, its author's display name (`dc:creator`: RSS's own `<author>` is an
 * email address, which the forum never publishes), its category and an excerpt of its opening
 * post as plain text (spoilers masked, never the author's HTML). Every text is escaped, and the
 * characters XML 1.0 refuses are dropped, so no post can break a feed. A reader takes an item's
 * description as HTML, so its excerpt is escaped for HTML first, then for XML: a `Vec<u8>` or a
 * `<b>` in a post shows as written, never as markup. Plain data in, plain text out: the same
 * forum gives the same feeds.
 */
import {
	absoluteUrl,
	categoryFeedPath,
	categoryPagePath,
	collapse,
	escapeHtml,
	excerptOf,
	FEED_PATH,
	pickText,
	threadPath,
	TITLE_SEP
} from './head.mjs';

/** @typedef {import('./forum.mjs').Forum} Forum */
/** @typedef {import('./forum.mjs').Category} Category */
/** @typedef {import('./forum.mjs').Thread} Thread */

/** Threads per feed: the newest. */
export const FEED_ITEMS = 30;
/** An item's excerpt of the opening post, in characters at most. */
export const FEED_EXCERPT = 500;

/** What XML 1.0 refuses, even escaped: most C0 controls, lone surrogates, U+FFFE and U+FFFF. */
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

/**
 * `s` without the characters XML refuses.
 * @param {string} s
 */
export function xmlSafe(s) {
	return String(s).replace(NOT_XML, '');
}

/**
 * Text for an XML element or attribute: the characters XML refuses dropped, the rest escaped.
 * @param {string} s
 */
export function xmlText(s) {
	return xmlSafe(s)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

/**
 * A date as RSS writes it (RFC 822, with a four-digit year), in GMT.
 * @param {Date} d
 */
export function rfc822(d) {
	return d.toUTCString();
}

/**
 * @typedef {object} FeedItem
 * @property {string} title
 * @property {string} link absolute
 * @property {Date} date
 * @property {string} author a display name
 * @property {string} category
 * @property {string} excerpt plain text ('' when the post has none; the description, as HTML text)
 */

/**
 * @typedef {object} FeedChannel
 * @property {string} title
 * @property {string} link the page the feed follows, absolute
 * @property {string} description
 * @property {'ar' | 'en'} language
 * @property {string} self the feed's own address, absolute
 * @property {FeedItem[]} items newest first
 */

/** @param {string} tag @param {string} value */
const el = (tag, value) => `<${tag}>${xmlText(value)}</${tag}>`;

/**
 * An RSS 2.0 document. Its date is its newest item's, so a run that finds nothing new writes the
 * same feed again.
 * @param {FeedChannel} c
 */
export function rssXml(c) {
	const newest = c.items.reduce(
		(/** @type {Date | null} */ max, i) => (!max || i.date > max ? i.date : max),
		null
	);
	const items = c.items.map((i) =>
		[
			'\t\t<item>',
			`\t\t\t${el('title', i.title)}`,
			`\t\t\t${el('link', i.link)}`,
			`\t\t\t<guid isPermaLink="true">${xmlText(i.link)}</guid>`,
			`\t\t\t${el('pubDate', rfc822(i.date))}`,
			`\t\t\t${el('dc:creator', i.author)}`,
			`\t\t\t${el('category', i.category)}`,
			// readers parse an item's description as HTML: the text escaped for it, then for XML
			...(i.excerpt ? [`\t\t\t${el('description', escapeHtml(i.excerpt))}`] : []),
			'\t\t</item>'
		].join('\n')
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
		'\t<channel>',
		`\t\t${el('title', c.title)}`,
		`\t\t${el('link', c.link)}`,
		`\t\t${el('description', c.description)}`,
		`\t\t${el('language', c.language)}`,
		...(newest ? [`\t\t${el('lastBuildDate', rfc822(newest))}`] : []),
		`\t\t<atom:link href="${xmlText(c.self)}" rel="self" type="application/rss+xml" />`,
		...items,
		'\t</channel>',
		'</rss>',
		''
	].join('\n');
}

/**
 * The newest `n` of `threads`, newest first (pinned ones in their place by date).
 * @param {Thread[]} threads
 * @param {number} [n]
 */
export function newestThreads(threads, n = FEED_ITEMS) {
	return [...threads].sort((a, b) => b.created.getTime() - a.created.getTime()).slice(0, n);
}

/**
 * Every feed of an open forum, by path inside the output folder: `feed.xml` and
 * `c/<key>/feed.xml` per public category. None while the forum requires sign-in.
 * @param {Forum} forum
 * @param {{ origin: string }} o
 * @returns {Map<string, string>}
 */
export function buildFeeds(forum, o) {
	/** @type {Map<string, string>} */
	const files = new Map();
	if (forum.closed) return files;
	const locale = forum.settings.locale;
	/** One line of text, the characters XML refuses dropped first (no gap where they were). */
	const line = (/** @type {string} */ s) => collapse(xmlSafe(s));
	const name = line(pickText(forum.settings.name, locale));
	const tagline = line(pickText(forum.settings.tagline, locale));
	/** @type {Map<string, Category>} */
	const cats = new Map(forum.publicCategories.map((c) => [c.key, c]));
	/** @param {Category} c */
	const catName = (c) => line(pickText(c.name, locale)) || c.key;
	/** @param {Thread} t @returns {FeedItem} */
	const item = (t) => {
		const c = cats.get(t.category);
		const body = xmlSafe(t.body);
		return {
			title: line(t.title) || excerptOf(body, 110) || t.shortname,
			link: absoluteUrl(o.origin, threadPath(t.category, t.shortname)),
			date: t.created,
			author: line(forum.names.get(t.owner) ?? '') || t.owner,
			category: c ? catName(c) : t.category,
			excerpt: excerptOf(body, FEED_EXCERPT)
		};
	};
	const readable = forum.threads.filter((t) => cats.has(t.category));

	files.set(
		FEED_PATH.slice(1),
		rssXml({
			title: name,
			link: absoluteUrl(o.origin, '/'),
			description: tagline || name,
			language: locale,
			self: absoluteUrl(o.origin, FEED_PATH),
			items: newestThreads(readable).map(item)
		})
	);
	for (const c of forum.publicCategories) {
		const title = [catName(c), name].filter(Boolean).join(TITLE_SEP);
		files.set(
			`c/${c.key}/feed.xml`,
			rssXml({
				title,
				link: absoluteUrl(o.origin, categoryPagePath(c.key)),
				description: line(pickText(c.description, locale)) || title,
				language: locale,
				self: absoluteUrl(o.origin, categoryFeedPath(c.key)),
				items: newestThreads(readable.filter((t) => t.category === c.key)).map(item)
			})
		);
	}
	return files;
}
