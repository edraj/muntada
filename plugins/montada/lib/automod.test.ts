// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	broughtBlocked,
	compileRules,
	hasLink,
	judgeNew,
	lastTextChange,
	matchWords,
	normalizeText,
	parseWordList,
	plugin,
	undeletes
} from './automod.mjs';

const rules = (lines: string[]) => parseWordList(lines);

describe('the words the rules read (dmart’s search normalization)', () => {
	it('drops case, accents, Arabic diacritics and tatweel, and splits on anything else', () => {
		expect(normalizeText('Héllo, WORLD!')).toBe('hello world');
		expect(normalizeText('مَرْحَبًا')).toBe('مرحبا');
		expect(normalizeText('سـلام')).toBe('سلام');
		expect(normalizeText('a-b_c.d')).toBe('a b c d');
		expect(normalizeText('')).toBe('');
		expect(normalizeText(null)).toBe('');
	});

	it('makes the alef forms, ى/ی, ة and ک one with their plain letters', () => {
		expect(normalizeText('أحمد إسلام آمن ٱلله')).toBe('احمد اسلام امن الله');
		expect(normalizeText('مستشفى')).toBe('مستشفي');
		expect(normalizeText('مدرسة')).toBe('مدرسه');
		expect(normalizeText('کتاب')).toBe('كتاب');
		// ئ and ؤ stay whole
		expect(normalizeText('هيئة سؤال')).toBe('هيئه سؤال');
	});

	it('reads every digit as its ASCII digit', () => {
		expect(normalizeText('٢٠٢٦ ۱۲')).toBe('2026 12');
		expect(normalizeText('𝟗')).toBe('9');
	});
});

describe('matching words', () => {
	it('matches whole words only, whatever their case or diacritics', () => {
		const r = rules(['spam', 'حمار']);
		expect(matchWords('This is SPAM.', r)).toEqual(['spam']);
		expect(matchWords('spammer here', r)).toEqual([]);
		expect(matchWords('antispam', r)).toEqual([]);
		expect(matchWords('يا حِمَار', r)).toEqual(['حمار']);
		expect(matchWords('الحمار', r)).toEqual([]);
	});

	it('a trailing * matches every word that starts so', () => {
		const r = rules(['spam*', 'كلب*']);
		expect(matchWords('a spammer', r)).toEqual(['spam*']);
		expect(matchWords('spam', r)).toEqual(['spam*']);
		expect(matchWords('antispam', r)).toEqual([]);
		expect(matchWords('كلبة', r)).toEqual(['كلب*']);
	});

	it('a line of several words matches them in a row', () => {
		const r = rules(['buy now', 'free mon*']);
		expect(matchWords('Buy   now!', r)).toEqual(['buy now']);
		expect(matchWords('now buy', r)).toEqual([]);
		expect(matchWords('get free money', r)).toEqual(['free mon*']);
	});

	it('reads a list: trims, leaves out blank and wordless lines and repeats', () => {
		const r = rules(['  spam ', '', '***', '!!', 'SPAM', 'x'.repeat(200)]);
		expect(r.map((x) => x.words.join(' '))).toEqual(['spam', 'x'.repeat(100)]);
		expect(parseWordList('spam')).toEqual([]);
	});
});

describe('links', () => {
	it('finds http(s) links and www. names', () => {
		expect(hasLink('see https://example.com')).toBe(true);
		expect(hasLink('[x](http://a.b)')).toBe(true);
		expect(hasLink('go to www.example.com')).toBe(true);
		expect(hasLink('plain text, no link. www')).toBe(false);
		expect(hasLink('email me at a@b.c')).toBe(false);
	});
});

describe('the rules', () => {
	it('are none when nothing is set', () => {
		expect(compileRules(null)).toBeNull();
		expect(compileRules({ blocked: [], held: [], links_min_posts: null })).toBeNull();
		expect(compileRules({ blocked: [], held: [], links_min_posts: 0 })).toBeNull();
		expect(compileRules({ blocked: [], held: [], links_min_posts: 5 })?.linksMinPosts).toBe(5);
	});

	const r = compileRules({ blocked: ['bad'], held: ['hold'], links_min_posts: 3 })!;
	const judge = (body: unknown, o: { queue?: boolean; posts?: number | null } = {}) =>
		judgeNew({
			rules: r,
			body,
			queue: o.queue ?? true,
			priorPosts: async () => (o.posts === undefined ? 0 : o.posts)
		});

	it('blocks a post with a blocked word in its title or text', async () => {
		expect(await judge({ title: 'A bad title', body: 'x' })).toBe('blocked');
		expect(await judge({ body: 'so bad' })).toBe('blocked');
		// blocked even without the queue
		expect(await judge({ body: 'bad' }, { queue: false })).toBe('blocked');
	});

	it('holds for a held word, or a newcomer’s link, only with the queue', async () => {
		expect(await judge({ body: 'please hold' })).toBe('words');
		expect(await judge({ body: 'see https://x.y' }, { posts: 2 })).toBe('links');
		expect(await judge({ body: 'see https://x.y' }, { posts: 3 })).toBeNull();
		expect(await judge({ body: 'see https://x.y' }, { posts: null })).toBeNull();
		expect(await judge({ body: 'please hold' }, { queue: false })).toBeNull();
		expect(await judge({ body: 'fine' })).toBeNull();
	});

	it('an edit brings a blocked word only when the text didn’t hold it before', () => {
		const rules = compileRules({ blocked: ['bad'], held: [] })!;
		expect(broughtBlocked({ old: { body: 'fine' }, changed: { body: 'now bad' } }, rules)).toBe(
			true
		);
		expect(
			broughtBlocked({ old: { body: 'bad then' }, changed: { body: 'bad still' } }, rules)
		).toBe(false);
		expect(broughtBlocked({ old: { title: '' }, changed: { title: 'bad' } }, rules)).toBe(true);
		expect(broughtBlocked({ old: {}, changed: {} }, rules)).toBe(false);
	});

	it('reads what an edit changed from the post’s history', () => {
		const h = [
			{ attributes: { timestamp: '2026-12-10T07:28:25.7', diff: { is_active: { new: true } } } },
			{
				attributes: {
					timestamp: '2026-12-10T07:28:25.8',
					diff: { 'payload.body.body': { old: 'first', new: 'second bad' } }
				}
			},
			{
				attributes: {
					timestamp: '2026-12-10T07:28:25.9',
					diff: { 'payload.body.body': { old: 'second bad', new: 'third bad' } }
				}
			}
		];
		expect(lastTextChange(h)).toEqual({
			old: { body: 'second bad' },
			changed: { body: 'third bad' }
		});
		expect(lastTextChange([h[0]])).toBeNull();
		expect(lastTextChange(null as never)).toBeNull();
		// the newest record is the update being judged: one that left the text alone is no text edit,
		// whatever older records changed
		const later = {
			attributes: {
				timestamp: '2026-12-10T07:28:26.0',
				diff: { 'payload.body.accepted_reply': { old: null, new: 'r1' } }
			}
		};
		expect(lastTextChange([...h, later])).toBeNull();
		const title = [
			{
				attributes: {
					timestamp: 't',
					diff: {
						'payload.body.title': { new: 'bad' },
						'payload.body.body': { old: 'a', new: 'b' }
					}
				}
			}
		];
		expect(lastTextChange(title)).toEqual({
			old: { title: '', body: 'a' },
			changed: { title: 'bad', body: 'b' }
		});
	});
});

/* ------------------------------------------------------------------ the hook */

interface World {
	ready?: boolean;
	queue?: boolean;
	rules?: unknown;
	body?: Record<string, unknown> | null;
	roles?: string[];
	posts?: number;
	history?: unknown[];
	fail?: 'delete' | 'load_user';
	token?: boolean;
}

function world(w: World) {
	const requests: { type: string; record: Record<string, unknown> }[] = [];
	const saved: unknown[] = [];
	const entries = new Map<string, unknown>();
	const post = (subpath: string, shortname: string) =>
		w.body === null
			? null
			: {
					shortname,
					subpath,
					uuid: 'u-1',
					owner_shortname: 'carol',
					payload: { content_type: 'json', schema_shortname: 'reply', body: w.body ?? {} }
				};
	const ctx = {
		space: 'montada',
		conf: { settings_ttl_ms: 0 },
		now: () => 0,
		log: () => {},
		marker: async (name: string) =>
			name === 'automod_ready'
				? w.ready !== false
				: name === 'queue_ready'
					? w.queue !== false
					: false,
		settings: async () => ({ custom_roles: [] }),
		loadEntry: async (subpath: string, shortname: string) => {
			if (subpath === '/automod') return { shortname, payload: { body: w.rules } };
			const key = `${subpath}/${shortname}`;
			if (entries.has(key)) return entries.get(key);
			if (subpath.startsWith('/pending/'))
				return requests.some((r) => r.type === 'move') ? post(subpath, shortname) : null;
			return post(subpath, shortname);
		},
		callback: async (op: string, args: Record<string, unknown>) => {
			if (op === 'load_user') {
				if (w.fail === 'load_user') throw new Error('stdin closed');
				return { shortname: 'carol', roles: w.roles ?? ['montada_member'] };
			}
			if (op === 'save_entry') {
				saved.push(args.entry);
				return { code: 0 };
			}
			throw new Error(`unexpected ${op}`);
		},
		token: async () => (w.token === false ? null : 'tok'),
		query: async (q: Record<string, unknown>) =>
			q.type === 'history'
				? { status: 'success', records: w.history ?? [] }
				: { status: 'success', attributes: { total: (w.posts ?? 0) + 1 } },
		request: async (type: string, record: Record<string, unknown>) => {
			requests.push({ type, record });
			if (type === 'delete' && w.fail === 'delete') return { status: 'failed' };
			return { status: 'success' };
		}
	};
	return { ctx, requests, saved };
}

const ev = (o: Record<string, unknown> = {}) => ({
	space_name: 'montada',
	subpath: '/c/pub/general/t1',
	shortname: 'r1',
	action_type: 'create',
	resource_type: 'content',
	schema_shortname: 'reply',
	user_shortname: 'carol',
	...o
});

const RULES = { blocked: ['bad*'], held: ['hold'], links_min_posts: 3 };
const run = async (e: unknown, w: World) => {
	const x = world({ rules: RULES, ...w });
	const r = await plugin.hook!(e, x.ctx);
	return { r, ...x };
};
const OK = { status: 'ok' };

describe('the automod hook', () => {
	it('removes a member’s new post with a blocked word', async () => {
		const x = await run(ev(), { body: { body: 'a badly worded reply' } });
		expect(x.r).toEqual(OK);
		expect(x.requests).toEqual([
			{
				type: 'delete',
				record: {
					resource_type: 'content',
					subpath: 'c/pub/general/t1',
					shortname: 'r1',
					attributes: {}
				}
			}
		]);
	});

	it('answers an error when the removal fails, so dmart delivers it again', async () => {
		const x = await run(ev(), { body: { body: 'bad' }, fail: 'delete' });
		expect(x.r.status).toBe('error');
	});

	it('moves a held post into its author’s queue folder, with the reason', async () => {
		const x = await run(ev(), { body: { body: 'please hold this' } });
		expect(x.r).toEqual(OK);
		expect(x.requests[0].type).toBe('move');
		expect(x.requests[0].record.attributes).toEqual({
			src_subpath: 'c/pub/general/t1',
			src_shortname: 'r1',
			dest_subpath: 'pending/carol/general/t1',
			dest_shortname: 'r1'
		});
		expect((x.saved[0] as { payload: { body: unknown } }).payload.body).toEqual({
			body: 'please hold this',
			held: 'words'
		});
		// a thread goes to /pending/<author>/<category>
		const t = await run(
			ev({ subpath: '/c/pub/general', shortname: 't9', schema_shortname: 'thread_q' }),
			{
				body: { title: 'x', body: 'see https://example.com' },
				posts: 0
			}
		);
		expect(t.requests[0].record.attributes).toMatchObject({
			dest_subpath: 'pending/carol/general'
		});
		expect((t.saved[0] as { payload: { body: { held: string } } }).payload.body.held).toBe('links');
	});

	it('lets staff, clean posts, and everything before the marker through', async () => {
		for (const w of [
			{ body: { body: 'bad' }, roles: ['montada_moderator'] },
			{ body: { body: 'bad' }, roles: ['montada_admin'] },
			{ body: { body: 'clean words' } },
			{ body: { body: 'bad' }, ready: false },
			{ body: { body: 'bad' }, rules: null },
			{ body: { body: 'hold' }, queue: false },
			{ body: { body: 'https://x.y' }, posts: 3 }
		]) {
			const x = await run(ev(), w as World);
			expect(x.r).toEqual(OK);
			expect(x.requests).toEqual([]);
		}
	});

	it('judges a post whatever its deleted flag, and one an update shows again as new', async () => {
		// made deleted, to be shown later with a patch: removed or held all the same
		const gone = await run(ev(), { body: { body: 'bad', deleted: true } });
		expect(gone.requests.map((r) => r.type)).toEqual(['delete']);
		const held = await run(ev(), { body: { body: 'hold', deleted: true } });
		expect(held.requests.map((r) => r.type)).toEqual(['move']);
		// a link by a member with 3 other posts (this deleted one isn't counted among them)
		const link = await run(ev(), { body: { body: 'https://x.y', deleted: true }, posts: 2 });
		expect(link.requests).toEqual([]);
		// an edit that clears `deleted` is judged as a new post: held words and links too
		const shown = (old: unknown, now: unknown) =>
			ev({
				action_type: 'update',
				attributes: { history_diff: { 'payload.body.deleted': { old, new: now } } }
			});
		const back = await run(shown(true, null), { body: { body: 'please hold this' } });
		expect(back.requests.map((r) => r.type)).toEqual(['move']);
		expect((back.saved[0] as { payload: { body: { held: string } } }).payload.body.held).toBe(
			'words'
		);
		const backLink = await run(shown(true, false), { body: { body: 'https://x.y' }, posts: 0 });
		expect(backLink.requests.map((r) => r.type)).toEqual(['move']);
		const backBad = await run(shown(true, null), { body: { body: 'bad' } });
		expect(backBad.requests.map((r) => r.type)).toEqual(['delete']);
		// deleting a post, or an edit that leaves the flag alone, is an edit as before
		for (const e of [shown(null, true), ev({ action_type: 'update' })]) {
			const x = await run(e, { body: { body: 'please hold this' } });
			expect(x.requests).toEqual([]);
			expect(x.saved).toEqual([]);
		}
		expect(undeletes(shown(true, null))).toBe(true);
		expect(undeletes(shown(false, true))).toBe(false);
		expect(undeletes(ev())).toBe(false);
	});

	it('judges nothing outside a category’s posts', async () => {
		for (const e of [
			ev({ action_type: 'move' }),
			ev({ action_type: 'delete' }),
			ev({ subpath: '/pending/carol/general' }),
			ev({ schema_shortname: 'comment' }),
			ev({ subpath: '/c/pub/general', schema_shortname: 'reply' }),
			ev({ space_name: 'other' })
		]) {
			const x = await run(e, { body: { body: 'bad' } });
			expect(x.requests).toEqual([]);
		}
	});

	it('fails open: no token, an unreadable post or account, a thrown callback', async () => {
		for (const w of [
			{ body: { body: 'bad' }, token: false },
			{ body: null },
			{ body: { body: 'bad' }, fail: 'load_user' as const }
		]) {
			const x = await run(ev(), w);
			expect(x.r).toEqual(OK);
			expect(x.requests).toEqual([]);
		}
		expect(plugin.failed!(new Error('x'), 'hook')).toEqual(OK);
	});

	it('undoes an edit that brought a blocked word, from the post’s history', async () => {
		const history = [
			{
				attributes: {
					timestamp: '2',
					diff: { 'payload.body.body': { old: 'kind words', new: 'badly put' } }
				}
			}
		];
		const x = await run(ev({ action_type: 'update' }), {
			body: { body: 'badly put', deleted: false },
			history
		});
		expect(x.r).toEqual(OK);
		expect(x.requests).toEqual([]);
		expect((x.saved[0] as { payload: { body: unknown } }).payload.body).toEqual({
			body: 'kind words',
			deleted: false
		});
	});

	it('leaves an edit that brought no blocked word (an old one is not its doing)', async () => {
		const history = [
			{
				attributes: {
					timestamp: '2',
					diff: { 'payload.body.title': { old: 'a', new: 'b' } }
				}
			}
		];
		const x = await run(ev({ action_type: 'update' }), {
			body: { title: 'b', body: 'bad old text' },
			history
		});
		expect(x.saved).toEqual([]);
		// and without a history to read, the edit stands
		const y = await run(ev({ action_type: 'update' }), { body: { body: 'bad' }, history: [] });
		expect(y.saved).toEqual([]);
		expect(y.r).toEqual(OK);
	});
});
