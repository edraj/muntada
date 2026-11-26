// @ts-check
/**
 * Reads the forum as a signed-out visitor sees it, through dmart's public API: the settings,
 * the categories a visitor reads, their threads (opening posts), each thread's reply count and
 * last reply, its first replies, and the authors' display names. Few requests: threads 100 at a
 * time per category, reply counts 100 threads at a time, replies for many threads at once, names
 * 100 at a time. The mappers mirror src/lib/model/mappers.ts for what a snapshot shows.
 */
import { PUBLIC_TIERS, visitorCanRead } from './head.mjs';

/** @typedef {import('./dmart.mjs').Client} Client */
/** @typedef {import('./head.mjs').I18nText} I18nText */
/** @typedef {import('./head.mjs').Locale} Locale */

/**
 * @typedef {object} Settings
 * @property {I18nText} name
 * @property {I18nText} tagline
 * @property {Locale} locale the forum's default language
 * @property {boolean} requireLogin
 * @property {string | null} icon the app icon's (else the logo's) stored file, "<name>.<ext>?v=…"
 */

/**
 * @typedef {object} Category
 * @property {string} key
 * @property {I18nText} name
 * @property {I18nText} description
 * @property {string | null} parent
 * @property {string} tier
 * @property {number} order
 */

/**
 * @typedef {object} Thread
 * @property {string} category
 * @property {string} tier
 * @property {string} shortname
 * @property {string} title
 * @property {string} body Markdown
 * @property {string[]} tags
 * @property {string} owner
 * @property {Date} created
 * @property {Date | null} edited the last content edit
 * @property {boolean} pinned
 * @property {number} replies not deleted
 * @property {Date | null} lastReply
 */

/**
 * @typedef {object} Reply
 * @property {string} shortname
 * @property {string} owner
 * @property {Date} created
 * @property {string} body Markdown
 */

/**
 * @typedef {object} Forum
 * @property {Settings} settings
 * @property {boolean} closed the forum requires sign-in: nothing is public
 * @property {Category[]} categories every category, parents before children
 * @property {Category[]} publicCategories the ones a visitor reads, in the same order
 * @property {Thread[]} threads the public threads, by category, pinned then newest
 * @property {Map<string, Reply[]>} replies the first replies, by thread path (/c/<tier>/<cat>/<thread>)
 * @property {Map<string, string>} names display names, by account
 * @property {boolean} truncated some threads were left out (maxThreads)
 */

/** Threads read per request. */
export const THREADS_PAGE = 100;
/** Threads per reply-count aggregation (its `@subpath:` list stays short). */
export const STATS_CHUNK = 100;
/** Replies read per request for many threads at once, at most. */
export const REPLY_BATCH = 200;
/** Threads per batched reply read, at most. */
export const REPLY_BATCH_THREADS = 50;
/** Profiles per request. */
export const PROFILES_CHUNK = 100;

const NOT_DELETED = '-@payload.body.deleted:true';
const THREAD_ONLY = '@payload.schema_shortname:thread_*';

const NAME_CH = '(?:[A-Za-z0-9_\\u0621-\\u064A\\u0660-\\u0669]|[\\u064B-\\u065F])';
const NAME = new RegExp(`^${NAME_CH}{1,64}$`);
/**
 * dmart's shortname rule (src/lib/model/paths.ts isShortname): the only names that reach a search
 * string or a folder on disk.
 * @param {unknown} s
 * @returns {s is string}
 */
export function isShortname(s) {
	return typeof s === 'string' && NAME.test(s);
}

/**
 * dmart's timestamps are wall-clock times in the dmart host's zone, without an offset: read in
 * this process's zone (set TZ to the dmart host's).
 * @param {unknown} s
 * @returns {Date | null}
 */
export function parseDmartDate(s) {
	if (typeof s !== 'string' || !s) return null;
	const d = new Date(s.replace(/(\.\d{3})\d+/, '$1'));
	return Number.isNaN(d.getTime()) ? null : d;
}

/** @param {unknown} v */
const str = (v) => (typeof v === 'string' ? v : '');
/** @param {unknown} v @returns {I18nText} */
const text = (v) => {
	const o = v && typeof v === 'object' ? /** @type {Record<string, unknown>} */ (v) : {};
	/** @type {I18nText} */
	const out = {};
	if (typeof o.en === 'string') out.en = o.en;
	if (typeof o.ar === 'string') out.ar = o.ar;
	return out;
};
/** @param {string} s */
const slash = (s) => (s.startsWith('/') ? s : '/' + s);

/**
 * The stored file of a media attachment on a retrieved entry, "<name>.<ext>?v=<version>"
 * (src/lib/forum/attachments.ts mediaFile).
 * @param {Record<string, any>} entry
 * @param {string} shortname
 */
export function mediaFile(entry, shortname) {
	const media = entry?.attachments?.media;
	if (!Array.isArray(media)) return null;
	const att = media.find((m) => m?.shortname === shortname);
	const body = att?.attributes?.payload?.body;
	if (typeof body !== 'string' || !/^[^/?#]+\.[A-Za-z0-9]+$/.test(body)) return null;
	const v = att?.attributes?.payload?.checksum ?? att?.attributes?.updated_at;
	return v ? `${body}?v=${encodeURIComponent(String(v).slice(0, 16))}` : body;
}

/**
 * The settings entry (/settings/forum, with its attachments).
 * @param {Record<string, any>} entry
 * @returns {Settings}
 */
export function toSettings(entry) {
	const b = entry?.payload?.body ?? {};
	return {
		name: text(b.name),
		tagline: text(b.tagline),
		locale: b.default_locale === 'en' ? 'en' : 'ar',
		// only a stored `true` closes the forum (the app reads a missing flag as open: defaults.ts)
		requireLogin: b.access?.require_login_to_read === true,
		icon: mediaFile(entry, 'app_icon') ?? mediaFile(entry, 'logo')
	};
}

/**
 * @param {Record<string, any>} rec a /categories query record
 * @returns {Category | null}
 */
export function toCategory(rec) {
	const b = rec?.attributes?.payload?.body ?? {};
	const key = str(b.key) || str(rec?.shortname);
	if (!key) return null;
	return {
		key,
		name: text(b.name),
		description: text(b.description),
		parent: typeof b.parent === 'string' && b.parent ? b.parent : null,
		tier: str(b.tier),
		order: Number.isFinite(b.order) ? b.order : 0
	};
}

/**
 * @param {Record<string, any>} rec a thread query record
 * @param {Category} cat its category
 * @returns {Thread | null} null for what is not a live thread of `cat`
 */
export function toThread(rec, cat) {
	const a = rec?.attributes ?? {};
	const p = a.payload ?? {};
	const b = p.body ?? {};
	if (!str(p.schema_shortname).startsWith('thread_') || b.deleted === true) return null;
	if (slash(str(rec.subpath)).replace(/\/+$/, '') !== `/c/${cat.tier}/${cat.key}`) return null;
	const created = parseDmartDate(a.created_at);
	if (!created || !str(rec.shortname)) return null;
	const edited = typeof b.edited_at === 'string' ? new Date(b.edited_at) : null;
	return {
		category: cat.key,
		tier: cat.tier,
		shortname: rec.shortname,
		title: str(b.title),
		body: str(b.body),
		tags: Array.isArray(b.tags)
			? b.tags.filter((/** @type {unknown} */ t) => typeof t === 'string' && t)
			: [],
		owner: str(a.owner_shortname),
		created,
		edited: edited && !Number.isNaN(edited.getTime()) ? edited : null,
		pinned: b.pinned === true,
		replies: 0,
		lastReply: null
	};
}

/**
 * @param {Record<string, any>} rec a reply query record
 * @returns {Reply | null}
 */
export function toReply(rec) {
	const a = rec?.attributes ?? {};
	const b = a.payload?.body ?? {};
	const created = parseDmartDate(a.created_at);
	if (b.deleted === true || !created || !str(rec?.shortname)) return null;
	return { shortname: rec.shortname, owner: str(a.owner_shortname), created, body: str(b.body) };
}

/** @param {{ tier: string, key: string }} c */
export const categoryFolder = (c) => `/c/${c.tier}/${c.key}`;
/** @param {Thread} t */
export const threadFolder = (t) => `/c/${t.tier}/${t.category}/${t.shortname}`;

/**
 * Parents before their children, each level by `order` then key; orphans and cycles as roots
 * (src/lib/state/forum.svelte.ts).
 * @param {Category[]} cats
 */
export function treeOrder(cats) {
	/** @param {Category} a @param {Category} b */
	const byOrder = (a, b) => a.order - b.order || a.key.localeCompare(b.key);
	const keys = new Set(cats.map((c) => c.key));
	/** @type {Map<string, Category[]>} */
	const kids = new Map();
	/** @type {Category[]} */
	const roots = [];
	for (const c of cats) {
		if (c.parent && c.parent !== c.key && keys.has(c.parent)) {
			kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
		} else roots.push(c);
	}
	/** @type {Category[]} */
	const out = [];
	const seen = new Set();
	/** @param {Category} c */
	const walk = (c) => {
		if (seen.has(c.key)) return;
		seen.add(c.key);
		out.push(c);
		for (const k of (kids.get(c.key) ?? []).sort(byOrder)) walk(k);
	};
	roots.sort(byOrder).forEach(walk);
	// a cycle of parents leaves its members unreached: they come last
	for (const c of cats.filter((x) => !seen.has(x.key)).sort(byOrder)) walk(c);
	return out;
}

/**
 * Packs threads into batched reply reads: a thread with more replies than one snapshot shows is
 * read alone (its first `limit`), the others together, up to REPLY_BATCH replies and
 * REPLY_BATCH_THREADS threads a read.
 * @param {Thread[]} threads
 * @param {number} limit
 * @returns {{ threads: Thread[], limit: number, alone: boolean }[]}
 */
export function replyBatches(threads, limit) {
	/** @type {{ threads: Thread[], limit: number, alone: boolean }[]} */
	const out = [];
	/** @type {Thread[]} */
	let batch = [];
	let sum = 0;
	const flush = () => {
		if (batch.length) out.push({ threads: batch, limit: sum, alone: false });
		batch = [];
		sum = 0;
	};
	for (const t of threads) {
		if (t.replies <= 0 || limit <= 0) continue;
		if (t.replies > limit) {
			out.push({ threads: [t], limit, alone: true });
			continue;
		}
		if (sum + t.replies > REPLY_BATCH || batch.length >= REPLY_BATCH_THREADS) flush();
		batch.push(t);
		sum += t.replies;
	}
	flush();
	return out;
}

/**
 * A missing folder (a category entry without its folder) lists nothing; any other failure ends
 * the run.
 * @param {unknown} e
 */
function isMissing(e) {
	const err = /** @type {{ status?: number, code?: number | null }} */ (e);
	return err?.status === 404 || err?.code === 220;
}

/**
 * @typedef {object} ReadOptions
 * @property {number} maxThreads at most this many threads in all (categories in order, each newest
 *   first: past it, the rest are left out)
 * @property {number} replies replies per thread snapshot
 * @property {(msg: string) => void} [warn]
 */

/**
 * The forum as a visitor reads it.
 * @param {Client} client
 * @param {ReadOptions} o
 * @returns {Promise<Forum>}
 */
export async function readForum(client, o) {
	const warn = o.warn ?? (() => {});
	const entry = await client.entry('/settings', 'forum', { attachments: true });
	if (!entry || !entry.payload?.body || typeof entry.payload.body !== 'object') {
		throw new Error('no /settings/forum entry: the forum is not installed, or the space is wrong');
	}
	const settings = toSettings(entry);
	/** @type {Forum} */
	const forum = {
		settings,
		closed: settings.requireLogin,
		categories: [],
		publicCategories: [],
		threads: [],
		replies: new Map(),
		names: new Map(),
		truncated: false
	};
	if (forum.closed) return forum;

	const { records } = await client.query({
		subpath: '/categories',
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['category'],
		retrieve_json_payload: true,
		limit: 1000
	});
	forum.categories = treeOrder(
		records.map(toCategory).filter((/** @type {Category | null} */ c) => c !== null)
	);
	forum.publicCategories = forum.categories.filter(
		(c) => isShortname(c.key) && PUBLIC_TIERS.includes(c.tier) && visitorCanRead(c.tier, false)
	);

	// the threads, newest first, each category in turn
	for (const cat of forum.publicCategories) {
		/** @type {Thread[]} */
		const own = [];
		// each page at the offset the rows so far reach (a dmart that answers fewer rows than
		// asked loses none), until the total, or without one until a page short of its limit, or
		// an empty page; a thread seen twice (a created_at tie across pages) is kept once
		const seen = new Set();
		for (let offset = 0; ;) {
			const room = o.maxThreads - forum.threads.length - own.length;
			if (room <= 0) {
				forum.truncated = true;
				break;
			}
			const limit = Math.min(THREADS_PAGE, room);
			let page;
			try {
				page = await client.query({
					subpath: categoryFolder(cat),
					exact_subpath: true,
					filter_types: ['content'],
					search: `${THREAD_ONLY} ${NOT_DELETED}`,
					sort_by: 'created_at',
					sort_type: 'descending',
					retrieve_json_payload: true,
					retrieve_total: true,
					limit,
					offset
				});
			} catch (e) {
				if (!isMissing(e)) throw e;
				warn(`category ${cat.key}: no folder ${categoryFolder(cat)}`);
				break;
			}
			for (const r of page.records) {
				const t = toThread(r, cat);
				if (!t || !isShortname(t.shortname) || seen.has(t.shortname)) continue;
				seen.add(t.shortname);
				own.push(t);
			}
			offset += page.records.length;
			if (page.records.length === 0) break;
			if (page.total === null ? page.records.length < limit : offset >= page.total) break;
		}
		own.sort(
			(a, b) => Number(b.pinned) - Number(a.pinned) || b.created.getTime() - a.created.getTime()
		);
		forum.threads.push(...own);

		// reply counts and last replies, deleted replies left out
		for (let i = 0; i < own.length; i += STATS_CHUNK) {
			const chunk = own.slice(i, i + STATS_CHUNK);
			const { records: rows } = await client.query({
				type: 'aggregation',
				subpath: categoryFolder(cat),
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search: `@subpath:${chunk.map(threadFolder).join('|')} ${NOT_DELETED}`,
				sort_by: 'subpath',
				sort_type: 'ascending',
				aggregation_data: {
					group_by: ['subpath'],
					reducers: [
						{ reducer_name: 'count', alias: 'n' },
						{ reducer_name: 'max', args: ['created_at'], alias: 'last' }
					]
				},
				limit: chunk.length
			});
			/** @type {Map<string, Record<string, unknown>>} */
			const bySubpath = new Map();
			for (const r of rows) {
				const a = r?.attributes ?? {};
				if (typeof a.subpath === 'string') bySubpath.set(slash(a.subpath), a);
			}
			for (const t of chunk) {
				const row = bySubpath.get(threadFolder(t));
				const n = Number(row?.n ?? 0);
				t.replies = Number.isFinite(n) && n > 0 ? n : 0;
				t.lastReply = parseDmartDate(row?.last);
			}
		}

		// the first top-level replies (the page's main list), many threads per read
		for (const b of replyBatches(own, o.replies)) {
			const { records: rows } = await client.query({
				subpath: b.alone ? threadFolder(b.threads[0]) : categoryFolder(cat),
				exact_subpath: b.alone,
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search:
					(b.alone ? '' : `@subpath:${b.threads.map(threadFolder).join('|')} `) +
					`@payload.body.parent:null ${NOT_DELETED}`,
				sort_by: 'created_at',
				sort_type: 'ascending',
				retrieve_json_payload: true,
				limit: b.limit
			});
			for (const r of rows) {
				const reply = toReply(r);
				const at = slash(str(r?.subpath)).replace(/\/+$/, '');
				if (!reply) continue;
				const list = forum.replies.get(at) ?? [];
				if (list.length < o.replies) list.push(reply);
				forum.replies.set(at, list);
			}
		}
	}

	// display names: the authors of what the snapshots show
	const authors = new Set(forum.threads.map((t) => t.owner));
	for (const list of forum.replies.values()) for (const r of list) authors.add(r.owner);
	const users = [...authors].filter(isShortname);
	for (let i = 0; i < users.length; i += PROFILES_CHUNK) {
		const chunk = users.slice(i, i + PROFILES_CHUNK);
		const { records: rows } = await client.query({
			subpath: '/profiles',
			filter_types: ['content'],
			filter_schema_names: ['profile'],
			search: `@subpath:${chunk.map((u) => `/profiles/${u}`).join('|')}`,
			retrieve_json_payload: true,
			limit: chunk.length
		});
		for (const r of rows) {
			const user = slash(str(r?.subpath)).split('/').filter(Boolean).pop() ?? '';
			const name = str(r?.attributes?.payload?.body?.displayname).trim();
			if (chunk.includes(user) && name) forum.names.set(user, name);
		}
	}
	if (forum.truncated) warn(`more than ${o.maxThreads} threads: the oldest are left out`);
	return forum;
}
