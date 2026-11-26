// The snapshot generator (scripts/seo) and the app read the same dmart records into the same
// head: what a crawler reads in a snapshot is what the app then draws.
import { describe, expect, it } from 'vitest';
import { normalizeSettings } from '$lib/forum/settings';
import { toCategory as appCategory, toThread as appThread } from '$lib/model/mappers';
import type { Category } from '$lib/model/types';
import { SNAPSHOT_ID as APP_SNAPSHOT_ID } from './snapshot';
import { routeHead } from './route';
import {
	toCategory as genCategory,
	toPages,
	toSettings,
	toThread as genThread,
	type Category as GenCategory,
	type Forum
} from '../../../scripts/seo/forum.mjs';
import { categoryRecord, settingsEntry, threadRecord } from '../../../scripts/seo/forum.testkit';
import { buildOutput, SNAPSHOT_ID, STRINGS } from '../../../scripts/seo/pages.mjs';
import en from '$lib/i18n/en/shell.json';
import ar from '$lib/i18n/ar/shell.json';
import enLists from '$lib/i18n/en/lists.json';
import arLists from '$lib/i18n/ar/lists.json';
import enPages from '$lib/i18n/en/sitepages.json';
import arPages from '$lib/i18n/ar/sitepages.json';

const INDEX =
	'<!doctype html><html lang="ar" dir="rtl"><head></head><body><div></div></body></html>';
const ORIGIN = 'https://forum.example';

/** The head tags of a snapshot (the data-seo ones), as the app's model would draw them. */
function snapshotHead(html: string) {
	const attrs = (tag: string) =>
		Object.fromEntries(
			[...tag.matchAll(/(\w[\w:-]*)="([^"]*)"/g)].map((m) => [
				m[1],
				m[2]
					.replace(/&quot;/g, '"')
					.replace(/&#39;/g, "'")
					.replace(/&lt;/g, '<')
					.replace(/&gt;/g, '>')
					.replace(/&amp;/g, '&')
			])
		);
	const meta = [...html.matchAll(/<meta data-seo([^>]*)\/>/g)].map((m) => attrs(m[1]));
	const links = [...html.matchAll(/<link data-seo([^>]*)\/>/g)].map((m) => attrs(m[1]));
	const jsonLd = [
		...html.matchAll(/<script data-seo type="application\/ld\+json">([\s\S]*?)<\/script>/g)
	].map((m) => JSON.parse(m[1]) as Record<string, unknown>);
	return { meta, links, jsonLd };
}

describe('the generator and the app', () => {
	it('give a thread the same title, description, canonical, tags and JSON-LD', () => {
		const settingsRec = settingsEntry({ default_locale: 'ar' });
		const cats = [
			categoryRecord('kitchen', 'pub', { name: { en: 'Kitchen', ar: 'المطبخ' } }),
			categoryRecord('baking', 'pub', { parent: 'kitchen', name: { en: 'Baking', ar: 'خبز' } })
		];
		const rec = threadRecord(
			'c/pub/baking',
			'bread',
			{
				title: 'خبز "البيت" </script>',
				body: '## How\n\nKnead ||secret|| for **ten** minutes. [More](https://x.example)',
				tags: ['dough'],
				edited_at: '2026-12-02T08:00:00.000Z'
			},
			{ owner: 'alice' }
		);

		// the generator
		const genCats = cats.map((c) => genCategory(c)) as GenCategory[];
		const t = genThread(rec, genCats[1])!;
		t.replies = 4;
		const forum: Forum = {
			settings: toSettings(settingsRec),
			closed: false,
			pages: toPages(null),
			categories: genCats,
			publicCategories: genCats,
			threads: [t],
			replies: new Map(),
			names: new Map([['alice', 'Alice A.']]),
			truncated: false
		};
		const html = buildOutput(forum, { origin: ORIGIN, indexHtml: INDEX, image: null }).files.get(
			't/baking/bread/index.html'
		)!;
		const gen = snapshotHead(html);
		const genTitle = /<title data-seo>([^<]*)<\/title>/.exec(html)![1];

		// the app
		const app = routeHead({
			origin: ORIGIN,
			path: '/t/baking/bread',
			routeId: '/(front)/t/[cat]/[thread]',
			params: { cat: 'baking', thread: 'bread' },
			error: false,
			locale: 'ar',
			settings: normalizeSettings(settingsRec.payload.body as never),
			categories: cats.map((c) => appCategory(c as never)) as Category[],
			image: null,
			page: {
				kind: 'thread',
				path: '/t/baking/bread',
				thread: appThread(rec as never),
				missing: false,
				comments: 4,
				author: 'Alice A.'
			},
			t: (k) => k
		})!;

		expect(
			genTitle
				.replace(/&lt;/g, '<')
				.replace(/&gt;/g, '>')
				.replace(/&quot;/g, '"')
				.replace(/&amp;/g, '&')
		).toBe(app.title);
		expect(gen.meta).toEqual(app.meta);
		expect(gen.links).toEqual(app.links);
		expect(gen.jsonLd).toEqual(app.jsonLd);
		expect(app.title).toBe('خبز "البيت" </script> · خبز · منتدى');
	});

	it('give the home page and a category the same head, their RSS feed named alike', () => {
		const settingsRec = settingsEntry({ default_locale: 'ar' });
		const cats = [
			categoryRecord('kitchen', 'pub', { name: { en: 'Kitchen', ar: 'المطبخ "و" <كل>' } }),
			categoryRecord('baking', 'pub', { parent: 'kitchen', name: { en: 'Baking', ar: 'خبز' } })
		];
		const genCats = cats.map((c) => genCategory(c)) as GenCategory[];
		const forum: Forum = {
			settings: toSettings(settingsRec),
			closed: false,
			pages: toPages(null),
			categories: genCats,
			publicCategories: genCats,
			threads: [],
			replies: new Map(),
			names: new Map(),
			truncated: false
		};
		const files = buildOutput(forum, { origin: ORIGIN, indexHtml: INDEX, image: null }).files;
		const app = (path: string, routeId: string, params: Record<string, string>) =>
			routeHead({
				origin: ORIGIN,
				path,
				routeId,
				params,
				error: false,
				locale: 'ar',
				settings: normalizeSettings(settingsRec.payload.body as never),
				categories: cats.map((c) => appCategory(c as never)) as Category[],
				image: null,
				page: null,
				t: (k) => k,
				feeds: true
			})!;
		for (const [file, head] of [
			['index.html', app('/', '/(front)', {})],
			['c/baking/index.html', app('/c/baking', '/(front)/c/[cat]', { cat: 'baking' })],
			['c/kitchen/index.html', app('/c/kitchen', '/(front)/c/[cat]', { cat: 'kitchen' })]
		] as const) {
			const gen = snapshotHead(files.get(file)!);
			expect(gen.meta, file).toEqual(head.meta);
			expect(gen.links, file).toEqual(head.links);
			expect(gen.jsonLd, file).toEqual(head.jsonLd);
			expect(
				head.links.map((l) => l.rel),
				file
			).toEqual(['canonical', 'alternate']);
		}
		expect(files.has('c/kitchen/feed.xml')).toBe(true);
	});

	it('name the snapshot and its words alike', () => {
		expect(SNAPSHOT_ID).toBe(APP_SNAPSHOT_ID);
		expect(STRINGS.en).toEqual({
			categories: en.categories,
			latest: en.list_latest,
			replies: enLists.col_replies,
			rules: enPages.rules_title,
			about: enPages.about_title
		});
		expect(STRINGS.ar).toEqual({
			categories: ar.categories,
			latest: ar.list_latest,
			replies: arLists.col_replies,
			rules: arPages.rules_title,
			about: arPages.about_title
		});
	});

	it('give the Rules page the same title, description, canonical and tags', () => {
		const settingsRec = settingsEntry({
			default_locale: 'ar',
			pages: { rules: true, about: false }
		});
		const pagesRec = {
			updated_at: '2026-12-05T09:00:00.123456',
			payload: { body: { rules: '## كن لطيفًا\n\nلا **إزعاج** ||سر|| [هنا](https://x.example)' } }
		};
		const forum: Forum = {
			settings: toSettings(settingsRec),
			closed: false,
			pages: toPages(pagesRec),
			categories: [],
			publicCategories: [],
			threads: [],
			replies: new Map(),
			names: new Map(),
			truncated: false
		};
		const html = buildOutput(forum, { origin: ORIGIN, indexHtml: INDEX, image: null }).files.get(
			'rules/index.html'
		)!;
		const gen = snapshotHead(html);
		const genTitle = /<title data-seo>([^<]*)<\/title>/.exec(html)![1];

		const app = routeHead({
			origin: ORIGIN,
			path: '/rules',
			routeId: '/(front)/rules',
			params: {},
			error: false,
			locale: 'ar',
			settings: normalizeSettings(settingsRec.payload.body as never),
			categories: [],
			image: null,
			page: {
				kind: 'forumpage',
				path: '/rules',
				text: pagesRec.payload.body.rules,
				missing: false
			},
			t: (k) => (k === 'sitepages.rules_title' ? arPages.rules_title : k)
		})!;
		expect(genTitle).toBe(app.title);
		expect(gen.meta).toEqual(app.meta);
		expect(gen.links).toEqual(app.links);
		expect(gen.jsonLd).toEqual(app.jsonLd);
		expect(app.title).toBe('قواعد المنتدى · منتدى');
	});
});
