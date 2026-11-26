// The RSS feeds (feed.mjs), parsed as XML: well-formed whatever the authors wrote, every
// required element, escaped text, Arabic kept, public categories only, nothing while the forum
// requires sign-in. An item's description is read as a feed reader reads it, as HTML: the
// excerpt's text, never markup (`Vec<u8>` or a `<b>` in a post stays text).
import { describe, expect, it } from 'vitest';
import {
	buildFeeds,
	FEED_EXCERPT,
	FEED_ITEMS,
	newestThreads,
	rfc822,
	rssXml,
	xmlText
} from './feed.mjs';
import { toCategory, toPages, toSettings, toThread, type Category, type Forum } from './forum.mjs';
import { categoryRecord, settingsEntry, threadRecord } from './forum.testkit';

const ORIGIN = 'https://forum.example';
const ATOM = 'http://www.w3.org/2005/Atom';
const DC = 'http://purl.org/dc/elements/1.1/';

/** The document, or a failure naming the parser's complaint. */
function parse(xml: string): Document {
	const doc = new DOMParser().parseFromString(xml, 'application/xml');
	const error = doc.getElementsByTagName('parsererror')[0];
	if (error) throw new Error(`not well-formed: ${error.textContent}`);
	return doc;
}

const textOf = (el: Element | null | undefined, tag: string) =>
	el?.getElementsByTagName(tag)[0]?.textContent ?? null;

/**
 * An item's description as a feed reader shows it: its XML text parsed as HTML, which must hold
 * no element (the excerpt is text, whatever the post wrote), read back as text.
 */
function shownText(html: string | null): string | null {
	if (html === null) return null;
	const body = new DOMParser().parseFromString(html, 'text/html').body;
	expect(body.children, `markup in a description: ${html}`).toHaveLength(0);
	return body.textContent;
}

/** A feed's channel and items as plain data, checking the RSS 2.0 shape on the way. */
function readFeed(xml: string) {
	const doc = parse(xml);
	const rss = doc.documentElement;
	expect(rss.tagName).toBe('rss');
	expect(rss.getAttribute('version')).toBe('2.0');
	const channels = rss.getElementsByTagName('channel');
	expect(channels).toHaveLength(1);
	const channel = channels[0];
	const self = channel.getElementsByTagNameNS(ATOM, 'link');
	expect(self).toHaveLength(1);
	expect(self[0].getAttribute('rel')).toBe('self');
	expect(self[0].getAttribute('type')).toBe('application/rss+xml');
	const items = Array.from(channel.getElementsByTagName('item')).map((item) => {
		const guid = item.getElementsByTagName('guid')[0];
		return {
			title: textOf(item, 'title'),
			link: textOf(item, 'link'),
			guid: guid?.textContent ?? null,
			permaLink: guid?.getAttribute('isPermaLink') ?? null,
			pubDate: textOf(item, 'pubDate'),
			creator: item.getElementsByTagNameNS(DC, 'creator')[0]?.textContent ?? null,
			category: textOf(item, 'category'),
			description: shownText(textOf(item, 'description'))
		};
	});
	// the channel's own elements (an item's title is not the channel's)
	const own = (tag: string) =>
		Array.from(channel.children).find((c) => c.tagName === tag)?.textContent ?? null;
	return {
		title: own('title'),
		link: own('link'),
		description: own('description'),
		language: own('language'),
		lastBuildDate: own('lastBuildDate'),
		self: self[0].getAttribute('href'),
		items
	};
}

describe('the XML test helper', () => {
	it('fails on a document that is not well-formed', () => {
		expect(() => parse('<rss><channel><title>a & b</title></channel></rss>')).toThrow(
			/not well-formed/
		);
		expect(() => parse('<rss><title>\u0001</title></rss>')).toThrow(/not well-formed/);
	});
});

describe('xmlText', () => {
	it('escapes markup and quotes, keeps Arabic, drops what XML refuses', () => {
		expect(xmlText(`<b>"x" & 'y'</b>`)).toBe(
			'&lt;b&gt;&quot;x&quot; &amp; &apos;y&apos;&lt;/b&gt;'
		);
		expect(xmlText('خبز البيت')).toBe('خبز البيت');
		expect(xmlText('a\u0000b\u0008c\u000bd\u001fe￾f￿g')).toBe('abcdefg');
		// tabs and line breaks stay; a lone surrogate goes, a pair (an emoji) stays
		expect(xmlText('a\tb\nc\rd')).toBe('a\tb\nc\rd');
		expect(xmlText('x\ud800y\udc00z 😀')).toBe('xyz 😀');
	});
});

describe('rfc822', () => {
	it('writes the day, date, time and zone RSS expects', () => {
		expect(rfc822(new Date('2026-12-09T07:05:03Z'))).toBe('Wed, 09 Dec 2026 07:05:03 GMT');
	});
});

describe('rssXml', () => {
	it('a well-formed RSS 2.0 channel, its items, every text escaped', () => {
		const hostile = `</title><script>alert("x")</script> & 'q' ]]> \u0007`;
		const xml = rssXml({
			title: `Forum ${hostile}`,
			link: `${ORIGIN}/`,
			description: 'منتدى للنقاش',
			language: 'ar',
			self: `${ORIGIN}/feed.xml`,
			items: [
				{
					title: hostile,
					link: `${ORIGIN}/t/%D8%B9/x?a=1&b=2`,
					date: new Date('2026-12-02T10:00:00Z'),
					author: 'سارة "S" <s@x>',
					category: 'المطبخ & co',
					excerpt: `Text ${hostile}`
				},
				{
					title: 'Older',
					link: `${ORIGIN}/t/kitchen/older`,
					date: new Date('2026-12-01T10:00:00Z'),
					author: 'bob',
					category: 'Kitchen',
					excerpt: ''
				}
			]
		});
		expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"')).toBe(true);
		expect(xml).not.toContain('<script>');
		expect(xml).not.toContain('\u0007');
		const f = readFeed(xml);
		expect(f).toMatchObject({
			title: `Forum </title><script>alert("x")</script> & 'q' ]]> `,
			link: `${ORIGIN}/`,
			description: 'منتدى للنقاش',
			language: 'ar',
			lastBuildDate: 'Wed, 02 Dec 2026 10:00:00 GMT',
			self: `${ORIGIN}/feed.xml`
		});
		expect(f.items).toEqual([
			{
				title: `</title><script>alert("x")</script> & 'q' ]]> `,
				link: `${ORIGIN}/t/%D8%B9/x?a=1&b=2`,
				guid: `${ORIGIN}/t/%D8%B9/x?a=1&b=2`,
				permaLink: 'true',
				pubDate: 'Wed, 02 Dec 2026 10:00:00 GMT',
				creator: 'سارة "S" <s@x>',
				category: 'المطبخ & co',
				description: `Text </title><script>alert("x")</script> & 'q' ]]> `
			},
			{
				title: 'Older',
				link: `${ORIGIN}/t/kitchen/older`,
				guid: `${ORIGIN}/t/kitchen/older`,
				permaLink: 'true',
				pubDate: 'Tue, 01 Dec 2026 10:00:00 GMT',
				creator: 'bob',
				category: 'Kitchen',
				// no excerpt, no description
				description: null
			}
		]);
	});

	it('an excerpt is HTML-escaped text: a reader shows `Vec<u8>` and `<b>` as written', () => {
		const excerpt = 'Use Vec<u8> for bytes, not <b>bold</b> or &amp; tricks';
		const xml = rssXml({
			title: 'Forum',
			link: `${ORIGIN}/`,
			description: 'Forum',
			language: 'en',
			self: `${ORIGIN}/feed.xml`,
			items: [
				{
					title: 'Bytes',
					link: `${ORIGIN}/t/general/bytes`,
					date: new Date('2026-12-02T10:00:00Z'),
					author: 'ann',
					category: 'General',
					excerpt
				}
			]
		});
		// escaped for HTML, then for XML
		expect(xml).toContain(
			'<description>Use Vec&amp;lt;u8&amp;gt; for bytes, not &amp;lt;b&amp;gt;bold&amp;lt;/b&amp;gt; or &amp;amp;amp; tricks</description>'
		);
		const description = parse(xml)
			.getElementsByTagName('item')[0]
			.getElementsByTagName('description')[0].textContent;
		expect(description).toBe(
			'Use Vec&lt;u8&gt; for bytes, not &lt;b&gt;bold&lt;/b&gt; or &amp;amp; tricks'
		);
		expect(shownText(description)).toBe(excerpt);
	});

	it('an empty channel: still well-formed, no build date', () => {
		const f = readFeed(
			rssXml({
				title: 'Empty',
				link: `${ORIGIN}/c/empty`,
				description: 'Empty',
				language: 'en',
				self: `${ORIGIN}/c/empty/feed.xml`,
				items: []
			})
		);
		expect(f.items).toEqual([]);
		expect(f.lastBuildDate).toBeNull();
		expect(f.language).toBe('en');
	});
});

/** A forum like the generator reads it: kitchen (Arabic name) and its child baking are public. */
function forum(over: Partial<Forum> = {}): Forum {
	const categories = [
		toCategory(
			categoryRecord('kitchen', 'pub', { order: 1, name: { en: 'Kitchen', ar: 'المطبخ' } })
		),
		toCategory(categoryRecord('baking', 'pub', { parent: 'kitchen', order: 1 })),
		toCategory(categoryRecord('empty', 'pubreply', { order: 3 })),
		toCategory(categoryRecord('lounge', 'mem', { order: 2 }))
	] as Category[];
	const [kitchen, baking, empty] = categories;
	const bread = toThread(
		threadRecord(
			'c/pub/baking',
			'bread',
			{
				title: 'Bread </title> & "rolls"',
				body: 'Knead ||the secret|| well & <b>long</b>.\n\n```\nflour < water\n```',
				pinned: true
			},
			{ created: '2026-12-01T10:00:00.123456' }
		),
		baking
	)!;
	const soup = toThread(
		threadRecord(
			'c/pub/kitchen',
			'soup',
			{ title: 'شوربة العدس', body: 'وصفة **سهلة**' },
			{ owner: 'bob', created: '2026-12-03T10:00:00.5' }
		),
		kitchen
	)!;
	const stew = toThread(
		threadRecord('c/pub/kitchen', 'stew', {}, { created: '2026-12-02T10:00:00' }),
		kitchen
	)!;
	return {
		settings: toSettings(settingsEntry({ default_locale: 'ar' })),
		closed: false,
		pages: toPages(null),
		categories,
		publicCategories: [kitchen, baking, empty],
		threads: [bread, stew, soup],
		replies: new Map(),
		names: new Map([['alice', 'Alice A.']]),
		truncated: false,
		...over
	};
}

describe('buildFeeds', () => {
	it("writes the forum's feed and one per public category, none for members-only", () => {
		const files = buildFeeds(forum(), { origin: ORIGIN });
		expect([...files.keys()].sort()).toEqual([
			'c/baking/feed.xml',
			'c/empty/feed.xml',
			'c/kitchen/feed.xml',
			'feed.xml'
		]);
		for (const [path, xml] of files) {
			expect(xml, path).not.toContain('lounge');
			readFeed(xml);
		}
	});

	it("the forum's feed: the newest threads first, in the forum's language", () => {
		const f = forum();
		const [bread, stew, soup] = f.threads;
		const feed = readFeed(buildFeeds(f, { origin: `${ORIGIN}/` }).get('feed.xml')!);
		expect(feed).toMatchObject({
			title: 'منتدى',
			link: `${ORIGIN}/`,
			description: 'منتدى للنقاش',
			language: 'ar',
			self: `${ORIGIN}/feed.xml`,
			lastBuildDate: soup.created.toUTCString()
		});
		// newest first: a pinned thread is not put on top
		expect(feed.items.map((i) => i.link)).toEqual([
			`${ORIGIN}/t/kitchen/soup`,
			`${ORIGIN}/t/kitchen/stew`,
			`${ORIGIN}/t/baking/bread`
		]);
		expect(feed.items[0]).toEqual({
			title: 'شوربة العدس',
			link: `${ORIGIN}/t/kitchen/soup`,
			guid: `${ORIGIN}/t/kitchen/soup`,
			permaLink: 'true',
			pubDate: soup.created.toUTCString(),
			// no display name: the account
			creator: 'bob',
			category: 'المطبخ',
			description: 'وصفة سهلة'
		});
		expect(feed.items[2]).toMatchObject({
			title: 'Bread </title> & "rolls"',
			pubDate: bread.created.toUTCString(),
			creator: 'Alice A.',
			category: 'Baking',
			// plain text: the spoiler masked, the author's HTML not kept as markup
			description: 'Knead ░░░░ well & long. flour < water'
		});
		expect(stew.created.toUTCString()).toBe(feed.items[1].pubDate);
	});

	it("a category's feed: its own threads, named after it and the forum", () => {
		const files = buildFeeds(forum(), { origin: ORIGIN });
		const kitchen = readFeed(files.get('c/kitchen/feed.xml')!);
		expect(kitchen).toMatchObject({
			title: 'المطبخ · منتدى',
			link: `${ORIGIN}/c/kitchen`,
			description: 'About kitchen',
			language: 'ar',
			self: `${ORIGIN}/c/kitchen/feed.xml`
		});
		expect(kitchen.items.map((i) => i.title)).toEqual(['شوربة العدس', 'Title of stew']);
		const empty = readFeed(files.get('c/empty/feed.xml')!);
		expect(empty.items).toEqual([]);
		expect(empty.title).toBe('Empty · منتدى');
	});

	it('an Arabic category key: its file by name, its addresses percent-encoded', () => {
		const f = forum();
		const cat = toCategory(categoryRecord('مطبخ', 'pub', { name: { ar: 'مطبخ' } }))!;
		const t = toThread(threadRecord('c/pub/مطبخ', 'طبق', { title: 'طبق' }), cat)!;
		f.categories.push(cat);
		f.publicCategories.push(cat);
		f.threads.push(t);
		const xml = buildFeeds(f, { origin: ORIGIN }).get('c/مطبخ/feed.xml')!;
		const feed = readFeed(xml);
		const enc = encodeURIComponent;
		expect(feed.self).toBe(`${ORIGIN}/c/${enc('مطبخ')}/feed.xml`);
		expect(feed.link).toBe(`${ORIGIN}/c/${enc('مطبخ')}`);
		expect(feed.items[0].guid).toBe(`${ORIGIN}/t/${enc('مطبخ')}/${enc('طبق')}`);
	});

	it(`keeps the newest ${FEED_ITEMS}, and cuts a long post to ${FEED_EXCERPT} characters`, () => {
		const f = forum();
		const [kitchen] = f.publicCategories;
		f.threads = Array.from({ length: FEED_ITEMS + 5 }, (_, n) => {
			const t = toThread(
				threadRecord(
					'c/pub/kitchen',
					`t${n}`,
					{ body: 'word '.repeat(400) },
					{ created: new Date(Date.UTC(2026, 10, 1 + n)).toISOString().slice(0, 19) }
				),
				kitchen
			)!;
			return t;
		});
		const feed = readFeed(buildFeeds(f, { origin: ORIGIN }).get('feed.xml')!);
		expect(feed.items).toHaveLength(FEED_ITEMS);
		expect(feed.items[0].link).toBe(`${ORIGIN}/t/kitchen/t${FEED_ITEMS + 4}`);
		expect(feed.items.at(-1)?.link).toBe(`${ORIGIN}/t/kitchen/t5`);
		expect(Array.from(feed.items[0].description ?? '').length).toBeLessThanOrEqual(FEED_EXCERPT);
		expect(feed.items[0].description?.endsWith('…')).toBe(true);
		expect(newestThreads(f.threads, 2).map((t) => t.shortname)).toEqual([
			`t${FEED_ITEMS + 4}`,
			`t${FEED_ITEMS + 3}`
		]);
	});

	it('a post with characters XML refuses still makes a well-formed feed', () => {
		const f = forum();
		const [kitchen] = f.publicCategories;
		f.threads = [
			toThread(
				threadRecord('c/pub/kitchen', 'ctl', {
					title: 'Bell\u0007 and escape\u001b',
					body: 'Nul\u0000 here \ud800 and there'
				}),
				kitchen
			)!
		];
		const feed = readFeed(buildFeeds(f, { origin: ORIGIN }).get('c/kitchen/feed.xml')!);
		expect(feed.items[0].title).toBe('Bell and escape');
		expect(feed.items[0].description).toBe('Nul here and there');
	});

	it('the same forum gives the same feeds', () => {
		expect(buildFeeds(forum(), { origin: ORIGIN })).toEqual(
			buildFeeds(forum(), { origin: ORIGIN })
		);
	});

	it('nothing while the forum requires sign-in', () => {
		expect(buildFeeds(forum({ closed: true }), { origin: ORIGIN }).size).toBe(0);
	});
});
