// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Client } from './dmart.mjs';
import {
	isShortname,
	parseDmartDate,
	readForum,
	replyBatches,
	REPLY_BATCH,
	toCategory,
	toPages,
	toReply,
	toSettings,
	toThread,
	treeOrder,
	type Category,
	type Thread
} from './forum.mjs';
import {
	categoryRecord,
	profileRecord,
	replyRecord,
	settingsEntry,
	threadRecord
} from './forum.testkit';

const general = toCategory(categoryRecord('general', 'pub')) as Category;

describe('mappers', () => {
	it('settings: names, language, the sign-in switch (only a stored true closes), the icon', () => {
		const s = toSettings(settingsEntry({}, ['logo', 'app_icon']));
		expect(s).toEqual({
			name: { en: 'Montada', ar: 'منتدى' },
			tagline: { en: 'A forum', ar: 'منتدى للنقاش' },
			locale: 'en',
			requireLogin: false,
			icon: 'app_icon.png?v=abcdef0123456789',
			socialImage: null,
			pages: { rules: false, about: false },
			eventsEnabled: false,
			qaTypes: [],
			homeView: 'latest',
			repliesPerPage: 50,
			seo: {
				public_url: null,
				allow_indexing: true,
				verification: { google: '', bing: '', yandex: '' },
				indexnow: { enabled: false, key: null },
				index_tags: true,
				tag_min_threads: 2,
				ai_crawlers: 'allow',
				custom_robots: ''
			}
		});
		expect(toSettings(settingsEntry({}, ['logo'])).icon).toBe('logo.png?v=abcdef0123456789');
		expect(toSettings(settingsEntry({ access: {} })).requireLogin).toBe(false);
		expect(
			toSettings(settingsEntry({ access: { require_login_to_read: true } })).requireLogin
		).toBe(true);
		expect(toSettings(settingsEntry({ default_locale: 'fr' })).locale).toBe('ar');
		// only a stored true says a page is written
		expect(toSettings(settingsEntry({ pages: { rules: true, about: 'yes' } })).pages).toEqual({
			rules: true,
			about: false
		});
	});

	it('pages: their Markdown (dmart leaves an empty one out) and when they last changed', () => {
		expect(
			toPages({
				shortname: 'pages',
				updated_at: '2026-12-05T09:00:00.123456',
				payload: { body: { rules: '# Rules' } }
			})
		).toEqual({ rules: '# Rules', about: '', updated: new Date('2026-12-05T09:00:00.123') });
		expect(toPages(null)).toEqual({ rules: '', about: '', updated: null });
	});

	it('threads: live threads of their own folder only', () => {
		const t = toThread(
			threadRecord('c/pub/general', 't1', { edited_at: '2026-12-02T09:00:00Z' }),
			general
		);
		expect(t).toMatchObject({
			category: 'general',
			tier: 'pub',
			shortname: 't1',
			title: 'Title of t1',
			owner: 'alice',
			pinned: false,
			edited: new Date('2026-12-02T09:00:00Z')
		});
		expect(t?.created.getTime()).toBe(new Date('2026-12-01T10:00:00.123').getTime());
		expect(toThread(threadRecord('c/pub/general', 'd', { deleted: true }), general)).toBeNull();
		expect(toThread(threadRecord('c/mem/general', 'm'), general)).toBeNull();
		expect(
			toThread(threadRecord('c/pub/general', 'x', {}, { schema: 'reply' }), general)
		).toBeNull();
	});

	it('replies: deleted ones left out', () => {
		expect(toReply(replyRecord('c/pub/general/t1', 'r1'))).toMatchObject({
			shortname: 'r1',
			owner: 'bob',
			body: 'Reply r1'
		});
		expect(toReply(replyRecord('c/pub/general/t1', 'r2', { deleted: true }))).toBeNull();
	});

	it('names and dates', () => {
		expect(isShortname('سعيد_1')).toBe(true);
		expect(isShortname('a|b')).toBe(false);
		expect(isShortname('../x')).toBe(false);
		expect(parseDmartDate('nope')).toBeNull();
		expect(parseDmartDate('2026-01-02T03:04:05.678901')?.getMilliseconds()).toBe(678);
	});

	it('orders categories parents first, by order', () => {
		const cats = [
			toCategory(categoryRecord('b', 'pub', { order: 2 })),
			toCategory(categoryRecord('child', 'pub', { parent: 'b', order: 1 })),
			toCategory(categoryRecord('a', 'pub', { order: 1 })),
			toCategory(categoryRecord('loop1', 'pub', { parent: 'loop2', order: 9 })),
			toCategory(categoryRecord('loop2', 'pub', { parent: 'loop1', order: 9 }))
		] as Category[];
		expect(treeOrder(cats).map((c) => c.key)).toEqual(['a', 'b', 'child', 'loop1', 'loop2']);
	});
});

describe('replyBatches', () => {
	const t = (shortname: string, replies: number) => ({ shortname, replies }) as Thread;
	it('reads long threads alone and packs the rest', () => {
		const out = replyBatches([t('a', 0), t('b', 3), t('c', 25), t('d', 20)], 20);
		expect(out.map((b) => [b.threads.map((x) => x.shortname), b.limit, b.alone])).toEqual([
			[['c'], 20, true],
			[['b', 'd'], 23, false]
		]);
		const many = replyBatches(
			Array.from({ length: 30 }, (_, i) => t(`t${i}`, 10)),
			20
		);
		expect(many.every((b) => b.limit <= REPLY_BATCH)).toBe(true);
		expect(many.flatMap((b) => b.threads)).toHaveLength(30);
	});
});

/** A client answering from a table of handlers, recording what it was asked. */
function fakeClient(o: {
	settings: unknown;
	/** The /settings/pages entry (none by default). */
	pages?: unknown;
	query: (q: Record<string, unknown>) => { records: unknown[]; total?: number };
}) {
	const asked: Record<string, unknown>[] = [];
	const client: Client = {
		async entry(_subpath, shortname) {
			asked.push({ entry: shortname });
			return (shortname === 'pages' ? (o.pages ?? null) : o.settings) as Record<
				string,
				unknown
			> | null;
		},
		async query(q) {
			asked.push(q);
			const r = o.query(q);
			return {
				records: r.records as Record<string, unknown>[],
				total: r.total ?? null
			};
		},
		requests: () => asked.length
	};
	return { client, asked };
}

describe('readForum', () => {
	it('stops at the settings when the forum requires sign-in', async () => {
		const { client, asked } = fakeClient({
			settings: settingsEntry({ access: { require_login_to_read: true } }),
			query: () => ({ records: [] })
		});
		const forum = await readForum(client, { maxThreads: 10, replies: 20 });
		expect(forum.closed).toBe(true);
		expect(asked).toHaveLength(1);
	});

	it('reads the pages entry once, and only when the settings flag a page as written', async () => {
		const page = { payload: { body: { rules: 'Be kind.', about: 'Bread.' } } };
		const none = fakeClient({
			settings: settingsEntry(),
			pages: page,
			query: () => ({ records: [] })
		});
		expect((await readForum(none.client, { maxThreads: 10, replies: 20 })).pages.rules).toBe('');
		expect(none.asked.filter((q) => q.entry === 'pages')).toEqual([]);

		const flagged = fakeClient({
			settings: settingsEntry({ pages: { rules: true, about: false } }),
			pages: page,
			query: () => ({ records: [] })
		});
		const forum = await readForum(flagged.client, { maxThreads: 10, replies: 20 });
		expect(forum.pages).toMatchObject({ rules: 'Be kind.', about: 'Bread.' });
		expect(flagged.asked.filter((q) => q.entry === 'pages')).toHaveLength(1);

		// a forum that requires sign-in: nothing past the settings
		const closed = fakeClient({
			settings: settingsEntry({
				access: { require_login_to_read: true },
				pages: { rules: true, about: true }
			}),
			pages: page,
			query: () => ({ records: [] })
		});
		await readForum(closed.client, { maxThreads: 10, replies: 20 });
		expect(closed.asked).toEqual([{ entry: 'forum' }]);
	});

	it('fails without a settings entry (not installed, or the wrong space)', async () => {
		const { client } = fakeClient({ settings: null, query: () => ({ records: [] }) });
		await expect(readForum(client, { maxThreads: 10, replies: 20 })).rejects.toThrow(
			/not installed/
		);
	});

	it('reads the public categories only: threads, counts, first replies, names', async () => {
		const { client, asked } = fakeClient({
			settings: settingsEntry(),
			query: (q) => {
				if (q.subpath === '/categories')
					return {
						records: [
							categoryRecord('general', 'pub'),
							categoryRecord('lounge', 'mem'),
							categoryRecord('team', 'staff'),
							categoryRecord('news', 'pubstaff', { order: 2 })
						]
					};
				if (q.subpath === '/profiles') return { records: [profileRecord('alice', 'Alice A.')] };
				if (q.type === 'aggregation')
					return {
						records: [
							{
								attributes: {
									subpath: '/c/pub/general/t1',
									n: 2,
									last: '2026-12-03T08:00:00.000001'
								}
							}
						]
					};
				if (q.filter_schema_names && (q.filter_schema_names as string[])[0] === 'reply')
					return {
						records: [
							replyRecord('c/pub/general/t1', 'r1'),
							replyRecord('c/pub/general/t1', 'r2', { deleted: true })
						]
					};
				if (q.subpath === '/c/pub/general')
					return {
						records: [
							threadRecord('c/pub/general', 't1', { pinned: false }),
							threadRecord(
								'c/pub/general',
								't0',
								{ pinned: true },
								{ created: '2026-11-01T00:00:00' }
							)
						],
						total: 2
					};
				return { records: [] };
			}
		});
		const forum = await readForum(client, { maxThreads: 10, replies: 20 });
		expect(forum.publicCategories.map((c) => c.key)).toEqual(['general', 'news']);
		expect(forum.threads.map((t) => t.shortname)).toEqual(['t0', 't1']);
		const t1 = forum.threads.find((t) => t.shortname === 't1');
		expect(t1?.replies).toBe(2);
		expect(t1?.lastReply?.getTime()).toBe(new Date('2026-12-03T08:00:00').getTime());
		expect(forum.replies.get('/c/pub/general/t1')?.map((r) => r.shortname)).toEqual(['r1']);
		expect(forum.names.get('alice')).toBe('Alice A.');

		// never a members-only or staff folder
		const subpaths = asked.map((q) => String(q.subpath ?? ''));
		expect(subpaths.some((s) => s.includes('/c/mem') || s.includes('/c/staff'))).toBe(false);
		// the shapes sent
		const listing = asked.find((q) => q.subpath === '/c/pub/general' && !q.type);
		expect(listing).toMatchObject({
			exact_subpath: true,
			search: '@payload.schema_shortname:thread_* -@payload.body.deleted:true',
			sort_by: 'created_at',
			sort_type: 'descending'
		});
		const stats = asked.find((q) => q.type === 'aggregation');
		expect(stats?.search).toBe(
			'@subpath:/c/pub/general/t0|/c/pub/general/t1 -@payload.body.deleted:true'
		);
		const replies = asked.find(
			(q) => (q.filter_schema_names as string[] | undefined)?.[0] === 'reply' && !q.type
		);
		expect(replies).toMatchObject({
			subpath: '/c/pub/general',
			exact_subpath: false,
			search: '@subpath:/c/pub/general/t1 @payload.body.parent:null -@payload.body.deleted:true',
			limit: 2
		});
		expect(asked.find((q) => q.subpath === '/profiles')?.search).toBe(
			'@subpath:/profiles/alice|/profiles/bob'
		);
	});

	it('pages by the rows dmart answers, however few, until the total', async () => {
		const all = Array.from({ length: 130 }, (_, i) => threadRecord('c/pub/general', `t${i}`));
		const { client } = fakeClient({
			settings: settingsEntry(),
			query: (q) => {
				if (q.subpath === '/categories') return { records: [categoryRecord('general', 'pub')] };
				if (q.subpath === '/c/pub/general' && !q.type && !q.filter_schema_names) {
					const from = Number(q.offset);
					// at most 40 rows, whatever the limit; one row again from the page before
					return { records: all.slice(Math.max(0, from - 1), from + 40), total: all.length };
				}
				return { records: [] };
			}
		});
		const forum = await readForum(client, { maxThreads: 1000, replies: 20 });
		expect(forum.threads).toHaveLength(130);
		expect(new Set(forum.threads.map((t) => t.shortname)).size).toBe(130);
	});

	it('without a total, pages until a short page, within maxThreads', async () => {
		const all = Array.from({ length: 250 }, (_, i) => threadRecord('c/pub/general', `t${i}`));
		const asked: number[] = [];
		const listing = (q: Record<string, unknown>) => {
			asked.push(Number(q.offset));
			const from = Number(q.offset);
			return { records: all.slice(from, from + Number(q.limit)) };
		};
		const { client } = fakeClient({
			settings: settingsEntry(),
			query: (q) => {
				if (q.subpath === '/categories') return { records: [categoryRecord('general', 'pub')] };
				if (q.subpath === '/c/pub/general' && !q.type && !q.filter_schema_names) return listing(q);
				return { records: [] };
			}
		});
		const forum = await readForum(client, { maxThreads: 1000, replies: 20 });
		expect(forum.threads).toHaveLength(250);
		expect(asked).toEqual([0, 100, 200]);

		asked.length = 0;
		const capped = await readForum(client, { maxThreads: 150, replies: 20 });
		expect(capped.threads).toHaveLength(150);
		expect(capped.truncated).toBe(true);
		expect(asked).toEqual([0, 100]);
	});

	it('leaves out threads past maxThreads, and a category without its folder', async () => {
		const missing = Object.assign(new Error('not found'), { status: 404, code: 220 });
		const warnings: string[] = [];
		const { client } = fakeClient({
			settings: settingsEntry(),
			query: (q) => {
				if (q.subpath === '/categories')
					return {
						records: [categoryRecord('gone', 'pub'), categoryRecord('general', 'pub', { order: 2 })]
					};
				if (q.subpath === '/c/pub/gone') throw missing;
				if (q.subpath === '/c/pub/general' && !q.type && !q.filter_schema_names)
					return {
						records: Array.from({ length: Number(q.limit) }, (_, i) =>
							threadRecord('c/pub/general', `t${i}`)
						),
						total: 50
					};
				return { records: [] };
			}
		});
		const forum = await readForum(client, {
			maxThreads: 3,
			replies: 20,
			warn: (m) => warnings.push(m)
		});
		expect(forum.threads).toHaveLength(3);
		expect(forum.truncated).toBe(true);
		expect(warnings.join('\n')).toMatch(/no folder \/c\/pub\/gone/);
		expect(warnings.join('\n')).toMatch(/more than 3 threads/);
	});
});
