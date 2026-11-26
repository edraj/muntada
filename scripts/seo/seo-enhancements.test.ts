/* eslint-disable @typescript-eslint/no-explicit-any */
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	AI_CRAWLERS,
	extractPostImages,
	homeHead,
	repliesPerPage,
	robotsTxt,
	threadHead,
	threadPagePath
} from './head.mjs';
import { buildOutput, buildSitemaps } from './pages.mjs';
import { toCategory, toReply, toSettings, toThread, threadFolder } from './forum.mjs';
import type { Category, Forum, Reply, Thread } from './forum.mjs';
import { categoryRecord, replyRecord, settingsEntry, threadRecord } from './forum.testkit';

const INDEX = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Montada</title></head>
<body><div id="app"></div></body>
</html>`;

function ldOf(html: string): Record<string, any>[] {
	return [...html.matchAll(/<script data-seo type="application\/ld\+json">([^<]+)<\/script>/g)].map(
		(m) => JSON.parse(m[1])
	);
}

function makeForum(
	overrides: {
		settingsBody?: Record<string, unknown>;
		attachments?: string[];
		threads?: Thread[];
		replies?: Map<string, Reply[]>;
		sideReplies?: Map<string, Map<string, Reply[]>>;
		acceptedReplies?: Map<string, Reply>;
	} = {}
): Forum {
	const cat = toCategory(categoryRecord('general', 'pub')) as Category;
	const settings = toSettings(
		settingsEntry(
			{
				default_locale: 'en',
				features: { events: true },
				post_types: [
					{ key: 'discussion', qa: false },
					{ key: 'question', qa: true }
				],
				...(overrides.settingsBody ?? {})
			},
			overrides.attachments ?? ['logo']
		)
	);
	return {
		settings,
		closed: settings.requireLogin || !settings.seo.allow_indexing,
		pages: { rules: '', about: '', updated: null },
		categories: [cat],
		publicCategories: [cat],
		threads: overrides.threads ?? [],
		replies: overrides.replies ?? new Map(),
		sideReplies: overrides.sideReplies ?? new Map(),
		acceptedReplies: overrides.acceptedReplies ?? new Map(),
		names: new Map([
			['alice', 'Alice'],
			['bob', 'Bob'],
			['carol', 'Carol']
		]),
		truncated: false
	};
}

describe('SEO enhancements: pagination, nested side replies, Q&A, Events, Tags, Images, Sitemaps', () => {
	it('paginates threads and self-canonicalizes ?page=N at 10, 25, and 50 replies per page', () => {
		const cat = toCategory(categoryRecord('general', 'pub')) as Category;
		const t = toThread(
			threadRecord('/c/pub/general', 'long1', { title: 'Long debate', body: 'Start.' }),
			cat
		)!;
		const allReplies: Reply[] = Array.from({ length: 55 }, (_, i) =>
			toReply(
				replyRecord(
					'/c/pub/general/long1',
					`r${i + 1}`,
					{ body: `Reply number ${i + 1}` },
					{
						owner: i % 2 === 0 ? 'alice' : 'bob',
						created: `2026-12-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000000`
					}
				)
			)!
		);
		t.replies = allReplies.length;
		const folder = threadFolder(t);

		for (const pageSize of [10, 25, 50] as const) {
			const f = makeForum({
				settingsBody: { threads: { replies_per_page: pageSize } },
				threads: [t],
				replies: new Map([[folder, allReplies]])
			});
			expect(repliesPerPage(f.settings)).toBe(pageSize);
			const out = buildOutput(f, {
				origin: 'https://forum.example',
				indexHtml: INDEX,
				image: null
			});
			const expectedPages = Math.ceil(55 / pageSize);

			// Page 1 at bare URL
			const p1 = out.files.get('t/general/long1/index.html')!;
			expect(p1).toContain(
				'<link data-seo rel="canonical" href="https://forum.example/t/general/long1" />'
			);
			expect(p1).toContain('Reply number 1');
			expect(p1).toContain(`Reply number ${pageSize}`);
			expect(p1).not.toContain(`Reply number ${pageSize + 1}<`);

			// Page 2 at page-2/index.html with self-referencing ?page=2 canonical
			const p2 = out.files.get('t/general/long1/page-2/index.html')!;
			expect(p2).toBeDefined();
			expect(p2).toContain(
				'<link data-seo rel="canonical" href="https://forum.example/t/general/long1?page=2" />'
			);
			expect(p2).toContain(`Reply number ${pageSize + 1}`);
			expect(p2).toContain('Page 2');

			// Last page exists, page beyond does not
			expect(out.files.has(`t/general/long1/page-${expectedPages}/index.html`)).toBe(true);
			expect(out.files.has(`t/general/long1/page-${expectedPages + 1}/index.html`)).toBe(false);

			// Sitemap lists all numbered pages
			const sm = out.files.get('sitemap.xml')!;
			expect(sm).toContain('<loc>https://forum.example/t/general/long1</loc>');
			expect(sm).toContain(
				`<loc>https://forum.example/t/general/long1?page=${expectedPages}</loc>`
			);
		}
	});

	it('nests side replies in both HTML and DiscussionForumPosting JSON-LD', () => {
		const cat = toCategory(categoryRecord('general', 'pub')) as Category;
		const t = toThread(
			threadRecord('/c/pub/general', 't1', { title: 'Nested', body: 'Hello' }),
			cat
		)!;
		const host = toReply(
			replyRecord('/c/pub/general/t1', 'r1', { body: 'Top reply' }, { owner: 'bob' })
		)!;
		const side = toReply(
			replyRecord(
				'/c/pub/general/t1',
				's1',
				{ body: 'Side reply body', parent: 'r1' },
				{ owner: 'carol' }
			)
		)!;
		t.replies = 2;
		const folder = threadFolder(t);
		const f = makeForum({
			threads: [t],
			replies: new Map([[folder, [host]]]),
			sideReplies: new Map([[folder, new Map([['r1', [side]]])]])
		});
		const out = buildOutput(f, { origin: 'https://forum.example', indexHtml: INDEX, image: null });
		const html = out.files.get('t/general/t1/index.html')!;
		expect(html).toContain('class="seo-side-replies"');
		expect(html).toContain('id="s1"');
		expect(html).toContain('Side reply body');
		const posting = ldOf(html).find((x) => x['@type'] === 'DiscussionForumPosting')!;
		expect(posting.comment).toHaveLength(1);
		expect(posting.comment[0].text).toBe('Top reply');
		expect(posting.comment[0].comment).toHaveLength(1);
		expect(posting.comment[0].comment[0].text).toBe('Side reply body');
		expect(posting.comment[0].comment[0].author.name).toBe('Carol');
	});

	it('emits QAPage JSON-LD with acceptedAnswer (even if accepted answer is on page 2)', () => {
		const cat = toCategory(categoryRecord('general', 'pub')) as Category;
		const rec = threadRecord(
			'/c/pub/general',
			'q1',
			{
				title: 'How to bake sourdough?',
				body: 'Need hydration tips.',
				accepted_reply: 'r12'
			},
			{ schema: 'thread_question' }
		);
		const t = toThread(rec, cat, ['question'])!;
		const replies = Array.from({ length: 12 }, (_, i) =>
			toReply(
				replyRecord('/c/pub/general/q1', `r${i + 1}`, { body: `Answer ${i + 1}` }, { owner: 'bob' })
			)!
		);
		t.replies = 12;
		const folder = threadFolder(t);
		const f = makeForum({
			settingsBody: { threads: { replies_per_page: 10 } },
			threads: [t],
			replies: new Map([[folder, replies]]),
			acceptedReplies: new Map([[folder, replies[11]]])
		});
		const out = buildOutput(f, { origin: 'https://forum.example', indexHtml: INDEX, image: null });
		const html = out.files.get('t/general/q1/index.html')!;
		const qa = ldOf(html).find((x) => x['@type'] === 'QAPage')!;
		expect(qa).toBeDefined();
		expect(qa.mainEntity['@type']).toBe('Question');
		expect(qa.mainEntity.acceptedAnswer['@type']).toBe('Answer');
		expect(qa.mainEntity.acceptedAnswer.text).toBe('Answer 12');
		expect(qa.mainEntity.suggestedAnswer.length).toBe(10);
	});

	it('emits Event JSON-LD on event threads and generates /events CollectionPage', () => {
		const cat = toCategory(categoryRecord('general', 'pub')) as Category;
		const start = Date.parse('2027-03-15T18:00:00Z');
		const end = Date.parse('2027-03-15T20:00:00Z');
		const rec = threadRecord('/c/pub/general', 'ev1', {
			title: 'Spring Meetup',
			body: 'Join us!',
			event: { start, end, tz: 'UTC', location: 'Amman', link: 'https://meet.example/spring' }
		});
		const t = toThread(rec, cat)!;
		const f = makeForum({ threads: [t] });
		const out = buildOutput(f, { origin: 'https://forum.example', indexHtml: INDEX, image: null });

		const threadHtml = out.files.get('t/general/ev1/index.html')!;
		const evLd = ldOf(threadHtml).find((x) => x['@type'] === 'Event')!;
		expect(evLd).toBeDefined();
		expect(evLd.name).toBe('Spring Meetup');
		expect(evLd.startDate).toBe('2027-03-15T18:00:00.000Z');
		expect(evLd.endDate).toBe('2027-03-15T20:00:00.000Z');
		expect(evLd.location).toEqual([
			{ '@type': 'Place', name: 'Amman' },
			{ '@type': 'VirtualLocation', url: 'https://meet.example/spring' }
		]);

		const evPage = out.files.get('events/index.html')!;
		expect(evPage).toContain('Spring Meetup');
		expect(ldOf(evPage).find((x) => x['@type'] === 'CollectionPage')).toBeDefined();
		expect(out.files.get('sitemap.xml')).toContain('https://forum.example/events');
	});

	it('gates tag pages by index_tags and tag_min_threads', () => {
		const cat = toCategory(categoryRecord('general', 'pub')) as Category;
		const t1 = toThread(threadRecord('/c/pub/general', 't1', { tags: ['rust', 'rare'] }), cat)!;
		const t2 = toThread(threadRecord('/c/pub/general', 't2', { tags: ['rust'] }), cat)!;
		const f = makeForum({
			settingsBody: { seo: { index_tags: true, tag_min_threads: 2 } },
			threads: [t1, t2]
		});
		const out = buildOutput(f, { origin: 'https://forum.example', indexHtml: INDEX, image: null });
		expect(out.files.has('tag/rust/index.html')).toBe(true);
		expect(out.files.has('tag/rare/index.html')).toBe(false);
		expect(out.files.get('sitemap.xml')).toContain('https://forum.example/tag/rust');
		expect(out.files.get('sitemap.xml')).not.toContain('tag/rare');
	});

	it('extracts only verified public DMART images and upgrades Twitter card to summary_large_image', () => {
		const md =
			'Look ![Bread](/api/public/payload/media/montada/c/pub/general/t1/bread.jpg) ' +
			'and ![External](https://evil.example/track.png) ' +
			'and ![Private](/api/public/payload/media/montada/c/staff/mod/t2/secret.png)';
		const imgs = extractPostImages(md, {
			publicDmartUrl: '/api',
			origin: 'https://forum.example',
			space: 'montada'
		});
		expect(imgs).toEqual([
			{
				url: 'https://forum.example/api/public/payload/media/montada/c/pub/general/t1/bread.jpg',
				alt: 'Bread'
			}
		]);
		const head = threadHead(
			{
				origin: 'https://forum.example',
				name: 'Montada',
				tagline: '',
				locale: 'en',
				image: 'https://forum.example/logo.png',
				socialImage: null
			},
			{
				category: { key: 'general', name: 'General', description: '' },
				parents: [],
				thread: {
					category: 'general',
					shortname: 't1',
					title: 'Bread',
					body: md,
					author: { shortname: 'alice', name: 'Alice' },
					published: '2026-12-01T00:00:00Z',
					comments: 0,
					tags: [],
					images: imgs.map((i) => i.url)
				},
				comments: [],
				index: true
			}
		);
		expect(head.meta.find((m) => m.name === 'twitter:card')?.content).toBe('summary_large_image');
		expect(head.meta.find((m) => m.property === 'og:image')?.content).toBe(imgs[0].url);
	});

	it('renders verification metas on home, IndexNow key file, AI crawler policy, and allow_indexing=false', () => {
		const head = homeHead(
			{
				origin: 'https://forum.example',
				name: 'Montada',
				tagline: '',
				locale: 'en',
				image: null,
				verification: { google: 'g-tok', bing: 'b-tok', yandex: 'y-tok' }
			},
			{ index: true }
		);
		expect(head.meta.find((m) => m.name === 'google-site-verification')?.content).toBe('g-tok');
		expect(head.meta.find((m) => m.name === 'msvalidate.01')?.content).toBe('b-tok');
		expect(head.meta.find((m) => m.name === 'yandex-verification')?.content).toBe('y-tok');

		const robotsBlockedAi = robotsTxt({
			sitemap: 'https://forum.example/sitemap.xml',
			aiCrawlers: 'disallow',
			customRobots: 'Disallow: /custom-block'
		});
		for (const bot of AI_CRAWLERS)
			expect(robotsBlockedAi).toContain(`User-agent: ${bot}\nDisallow: /`);
		expect(robotsBlockedAi).toContain('Disallow: /custom-block');

		const fKey = makeForum({
			settingsBody: { seo: { indexnow: { enabled: true, key: 'abcdef1234567890' } } }
		});
		const outKey = buildOutput(fKey, {
			origin: 'https://forum.example',
			indexHtml: INDEX,
			image: null
		});
		expect(outKey.files.get('abcdef1234567890.txt')).toBe('abcdef1234567890\n');

		const fClosed = makeForum({ settingsBody: { seo: { allow_indexing: false } } });
		const outClosed = buildOutput(fClosed, {
			origin: 'https://forum.example',
			indexHtml: INDEX,
			image: null
		});
		expect(outClosed.files.get('robots.txt')).toBe('User-agent: *\nDisallow: /\n');
		expect(outClosed.files.has('index.html')).toBe(false);
	});

	it('splits into a valid Sitemap Index when exceeding inline threshold', () => {
		const threads = Array.from({ length: 12 }, (_, i) => ({
			loc: `https://forum.example${threadPagePath('general', `t${i}`)}`,
			lastmod: new Date('2026-12-01T00:00:00Z')
		}));
		const sm = buildSitemaps(
			'https://forum.example',
			{
				core: [{ loc: 'https://forum.example/', lastmod: new Date('2026-12-01T00:00:00Z') }],
				categories: [{ loc: 'https://forum.example/c/general', lastmod: null }],
				threads,
				tags: []
			},
			{ inlineMax: 5, chunkMax: 5 }
		);
		expect(sm.totalUrls).toBe(14);
		const root = sm.files.get('sitemap.xml')!;
		expect(root).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
		expect(root).toContain('<loc>https://forum.example/sitemaps/core.xml</loc>');
		expect(root).toContain('<loc>https://forum.example/sitemaps/categories.xml</loc>');
		expect(root).toContain('<loc>https://forum.example/sitemaps/threads-1.xml</loc>');
		expect(root).toContain('<loc>https://forum.example/sitemaps/threads-2.xml</loc>');
		expect(root).toContain('<loc>https://forum.example/sitemaps/threads-3.xml</loc>');
		expect(sm.files.get('sitemaps/threads-1.xml')).toContain('<urlset');
		expect(sm.files.get('sitemaps/threads-3.xml')).toContain('t11');
	});
});
