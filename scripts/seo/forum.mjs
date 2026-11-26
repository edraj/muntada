// @ts-check
/**
 * Reads the forum as a signed-out visitor sees it, through dmart's public API: the settings,
 * the Rules and About pages when the settings say they are written, the categories a visitor
 * reads, their threads (opening posts), each thread's reply count and last reply, its replies
 * and side replies, and the authors' display names. Few requests: threads 100 at a time per
 * category, reply counts 100 threads at a time, replies for many threads at once, names 100 at a
 * time. Also provides targeted single-route readers for `montada-serve` and edge adapters.
 * The mappers mirror src/lib/model/mappers.ts for what snapshots and SSR pages show.
 */
import {
	DEFAULT_TAG_MIN_THREADS,
	FORUM_PAGE_KEYS,
	INDEXNOW_KEY_RE,
	PUBLIC_TIERS,
	isSafeTag,
	normalizeOrigin,
	repliesPerPage,
	sanitizeCustomRobots,
	visitorCanRead
} from './head.mjs';

/** @typedef {import('./dmart.mjs').Client} Client */
/** @typedef {import('./head.mjs').I18nText} I18nText */
/** @typedef {import('./head.mjs').Locale} Locale */
/** @typedef {import('./head.mjs').ForumPageKey} ForumPageKey */
/** @typedef {import('./head.mjs').RepliesPerPage} RepliesPerPage */
/** @typedef {import('./head.mjs').EventInput} EventInput */

/**
 * @typedef {object} SeoConfig
 * @property {string | null} public_url
 * @property {boolean} allow_indexing
 * @property {{ google: string, bing: string, yandex: string }} verification
 * @property {{ enabled: boolean, key: string | null }} indexnow
 * @property {boolean} index_tags
 * @property {number} tag_min_threads
 * @property {'allow' | 'disallow'} ai_crawlers
 * @property {string} custom_robots
 */

/**
 * @typedef {object} Settings
 * @property {I18nText} name
 * @property {I18nText} tagline
 * @property {Locale} locale the forum's default language
 * @property {boolean} requireLogin
 * @property {string | null} icon the app icon's (else the logo's) stored file, "<name>.<ext>?v=…"
 * @property {string | null} socialImage custom 1200x630 social card attachment, "<name>.<ext>?v=…"
 * @property {Record<ForumPageKey, boolean>} pages which of Rules and About are written
 * @property {boolean} eventsEnabled whether features.events is on
 * @property {string[]} qaTypes post type keys with qa === true
 * @property {'latest' | 'top' | 'categories'} homeView default home view
 * @property {RepliesPerPage} repliesPerPage normalized settings.threads.replies_per_page (10|25|50)
 * @property {SeoConfig} seo
 */

/**
 * The forum's Rules and About pages (/settings/pages; src/lib/model/forumPages.ts).
 * @typedef {object} Pages
 * @property {string} rules Markdown, '' when not written
 * @property {string} about Markdown, '' when not written
 * @property {Date | null} updated the entry's last change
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
 * @typedef {object} ThreadEvent
 * @property {number} start
 * @property {number | null} end
 * @property {string} tz
 * @property {string} location
 * @property {string | null} link
 * @property {number} until
 */

/**
 * @typedef {object} Thread
 * @property {string} category
 * @property {string} tier
 * @property {string} shortname
 * @property {string} postType
 * @property {boolean} qa
 * @property {string | null} acceptedReply
 * @property {ThreadEvent | null} event
 * @property {string} title
 * @property {string} body Markdown
 * @property {string[]} tags
 * @property {string} owner
 * @property {Date} created
 * @property {Date | null} edited the last content edit
 * @property {boolean} pinned
 * @property {number} replies not deleted (top-level + side replies)
 * @property {Date | null} lastReply
 */

/**
 * @typedef {object} Reply
 * @property {string} shortname
 * @property {string} owner
 * @property {Date} created
 * @property {Date | null} edited
 * @property {string | null} parent host reply shortname for side replies, null for top-level
 * @property {string} body Markdown
 */

/**
 * @typedef {object} SiteMeta
 * @property {Settings} settings
 * @property {boolean} closed true when requireLogin is true or allow_indexing is false
 * @property {Category[]} categories every category, parents before children
 * @property {Category[]} publicCategories the ones a visitor reads, in the same order
 */

/**
 * @typedef {object} Forum
 * @property {Settings} settings
 * @property {boolean} closed the forum requires sign-in or disallows indexing
 * @property {Pages} pages
 * @property {Category[]} categories every category, parents before children
 * @property {Category[]} publicCategories the ones a visitor reads, in the same order
 * @property {Thread[]} threads the public threads, by category, pinned then newest
 * @property {Map<string, Reply[]>} replies top-level replies, by thread path (/c/<tier>/<cat>/<thread>)
 * @property {Map<string, Map<string, Reply[]>>} [sideReplies] side replies, by thread path then host shortname
 * @property {Map<string, Reply>} [acceptedReplies] resolved accepted answers for Q&A threads, by thread path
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
/** Host reply shortnames per batched side-reply query. */
export const SIDE_HOSTS_CHUNK = 50;
/** Profiles per request. */
export const PROFILES_CHUNK = 100;
/** Default max top-level replies read per thread in full-forum snapshot mode. */
export const DEFAULT_MAX_REPLIES = 1000;

const NOT_DELETED = '-@payload.body.deleted:true';
const THREAD_ONLY = '@payload.schema_shortname:thread_*';
const DEFAULT_EVENT_LENGTH_MS = 60 * 60_000;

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
 * Normalizes `settings.seo` from a raw `/settings/forum` body.
 * @param {unknown} raw
 * @returns {SeoConfig}
 */
export function normalizeSeoConfig(raw) {
	const s = raw && typeof raw === 'object' ? /** @type {Record<string, any>} */ (raw) : {};
	const v = s.verification && typeof s.verification === 'object' ? s.verification : {};
	const ix = s.indexnow && typeof s.indexnow === 'object' ? s.indexnow : {};
	const rawKey = typeof ix.key === 'string' ? ix.key.trim() : '';
	const minThreads =
		typeof s.tag_min_threads === 'number' &&
		Number.isInteger(s.tag_min_threads) &&
		s.tag_min_threads >= 1 &&
		s.tag_min_threads <= 100
			? s.tag_min_threads
			: DEFAULT_TAG_MIN_THREADS;
	return {
		public_url: normalizeOrigin(s.public_url),
		allow_indexing: s.allow_indexing !== false,
		verification: {
			google: str(v.google).trim(),
			bing: str(v.bing).trim(),
			yandex: str(v.yandex).trim()
		},
		indexnow: {
			enabled: ix.enabled === true,
			key: INDEXNOW_KEY_RE.test(rawKey) ? rawKey : null
		},
		index_tags: s.index_tags !== false,
		tag_min_threads: minThreads,
		ai_crawlers: s.ai_crawlers === 'disallow' ? 'disallow' : 'allow',
		custom_robots: sanitizeCustomRobots(s.custom_robots)
	};
}

/**
 * The settings entry (/settings/forum, with its attachments).
 * @param {Record<string, any>} entry
 * @returns {Settings}
 */
export function toSettings(entry) {
	const b = entry?.payload?.body ?? {};
	const postTypes = Array.isArray(b.post_types) ? b.post_types : [];
	const qaTypes = postTypes
		.filter((/** @type {any} */ pt) => pt && typeof pt.key === 'string' && pt.qa === true)
		.map((/** @type {any} */ pt) => pt.key);
	return {
		name: text(b.name),
		tagline: text(b.tagline),
		locale: b.default_locale === 'en' ? 'en' : 'ar',
		// only a stored `true` closes the forum (the app reads a missing flag as open: defaults.ts)
		requireLogin: b.access?.require_login_to_read === true,
		icon: mediaFile(entry, 'app_icon') ?? mediaFile(entry, 'logo'),
		socialImage: mediaFile(entry, 'social_image'),
		// only a stored `true` says a page is written (src/lib/model/forumPages.ts)
		pages: { rules: b.pages?.rules === true, about: b.pages?.about === true },
		eventsEnabled: b.features?.events === true,
		qaTypes,
		homeView:
			b.home?.default_view === 'top' || b.home?.default_view === 'categories'
				? b.home.default_view
				: 'latest',
		repliesPerPage: repliesPerPage(b),
		seo: normalizeSeoConfig(b.seo)
	};
}

/**
 * Normalizes a thread's `body.event` (mirrors src/lib/model/event.ts normalizeEvent).
 * @param {unknown} raw
 * @returns {ThreadEvent | null}
 */
export function toThreadEvent(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const r = /** @type {Record<string, unknown>} */ (raw);
	if (typeof r.start !== 'number' || !Number.isFinite(r.start) || r.start <= 0) return null;
	const start = Math.trunc(r.start);
	const end =
		typeof r.end === 'number' && Number.isFinite(r.end) && r.end > start ? Math.trunc(r.end) : null;
	let link = null;
	if (typeof r.link === 'string' && r.link.trim() && r.link.length <= 500) {
		try {
			const u = new URL(r.link.trim());
			if ((u.protocol === 'https:' || u.protocol === 'http:') && u.hostname) link = r.link.trim();
		} catch {
			// ignore invalid URL
		}
	}
	return {
		start,
		end,
		tz: typeof r.tz === 'string' && r.tz && r.tz.length <= 64 ? r.tz : 'UTC',
		location: typeof r.location === 'string' ? r.location.slice(0, 200) : '',
		link,
		until: end ?? start + DEFAULT_EVENT_LENGTH_MS
	};
}

/**
 * The pages entry (/settings/pages), or none: both pages ''. dmart leaves empty strings out of
 * what it returns.
 * @param {Record<string, any> | null} entry
 * @returns {Pages}
 */
export function toPages(entry) {
	const b = entry?.payload?.body ?? {};
	return {
		rules: str(b.rules),
		about: str(b.about),
		updated: parseDmartDate(entry?.updated_at)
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
 * @param {Record<string, any>} rec a thread query record (or bare entry wrapped with attributes/subpath)
 * @param {Category} cat its category
 * @param {readonly string[]} [qaTypes] post type keys with qa === true
 * @returns {Thread | null} null for what is not a live thread of `cat`
 */
export function toThread(rec, cat, qaTypes = []) {
	const a = rec?.attributes ?? {};
	const p = a.payload ?? {};
	const b = p.body ?? {};
	const schema = str(p.schema_shortname);
	if (!schema.startsWith('thread_') || b.deleted === true) return null;
	if (slash(str(rec.subpath)).replace(/\/+$/, '') !== `/c/${cat.tier}/${cat.key}`) return null;
	const created = parseDmartDate(a.created_at);
	if (!created || !str(rec.shortname)) return null;
	const edited = typeof b.edited_at === 'string' ? new Date(b.edited_at) : null;
	const postType = schema.slice('thread_'.length);
	const qa = qaTypes.includes(postType);
	const acceptedReply =
		qa && typeof b.accepted_reply === 'string' && isShortname(b.accepted_reply)
			? b.accepted_reply
			: null;
	return {
		category: cat.key,
		tier: cat.tier,
		shortname: rec.shortname,
		postType,
		qa,
		acceptedReply,
		event: toThreadEvent(b.event),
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
 * Wraps a bare `/public/entry` response into the record shape `toThread` / `toReply` expect.
 * @param {Record<string, any>} entry
 * @param {string} subpath
 */
export function bareEntryAsRecord(entry, subpath) {
	return {
		shortname: entry.shortname,
		subpath,
		attributes: {
			owner_shortname: entry.owner_shortname,
			created_at: entry.created_at,
			updated_at: entry.updated_at,
			payload: entry.payload
		}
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
	const edited = typeof b.edited_at === 'string' ? new Date(b.edited_at) : null;
	const parent = typeof b.parent === 'string' && isShortname(b.parent) ? b.parent : null;
	return {
		shortname: rec.shortname,
		owner: str(a.owner_shortname),
		created,
		edited: edited && !Number.isNaN(edited.getTime()) ? edited : null,
		parent,
		body: str(b.body)
	};
}

/** @param {{ tier: string, key: string }} c */
export const categoryFolder = (c) => `/c/${c.tier}/${c.key}`;
/** @param {{ tier: string, category: string, shortname: string }} t */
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
 * Packs threads into batched reply reads: a thread with more replies than one batch or `limit` is
 * read alone (paginated up to `limit`), the others together, up to REPLY_BATCH replies and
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
		if (t.replies > limit || t.replies > REPLY_BATCH) {
			out.push({ threads: [t], limit: Math.min(t.replies, limit), alone: true });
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
 * Batch reads display names for a set of account shortnames from `/profiles`.
 * @param {Client} client
 * @param {Iterable<string>} authors
 * @returns {Promise<Map<string, string>>}
 */
export async function readNames(client, authors) {
	/** @type {Map<string, string>} */
	const names = new Map();
	const users = [...new Set(authors)].filter(isShortname);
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
			if (chunk.includes(user) && name) names.set(user, name);
		}
	}
	return names;
}

/**
 * Reads non-deleted side replies for `hostShortnames` inside `folder`, grouped by host shortname.
 * @param {Client} client
 * @param {string} folder thread folder `/c/<tier>/<cat>/<thread>`
 * @param {string[]} hostShortnames
 * @returns {Promise<Map<string, Reply[]>>}
 */
export async function readSideReplies(client, folder, hostShortnames) {
	/** @type {Map<string, Reply[]>} */
	const byHost = new Map();
	const hosts = [...new Set(hostShortnames)].filter(isShortname);
	if (!hosts.length) return byHost;
	const hostSet = new Set(hosts);
	for (let i = 0; i < hosts.length; i += SIDE_HOSTS_CHUNK) {
		const chunk = hosts.slice(i, i + SIDE_HOSTS_CHUNK);
		const seen = new Set();
		for (let offset = 0; ;) {
			const { records: rows, total } = await client.query({
				subpath: folder,
				exact_subpath: true,
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search: `@payload.body.parent:${chunk.join('|')} ${NOT_DELETED}`,
				sort_by: 'created_at',
				sort_type: 'ascending',
				retrieve_json_payload: true,
				retrieve_total: offset === 0,
				limit: REPLY_BATCH,
				offset
			});
			for (const r of rows) {
				const reply = toReply(r);
				if (!reply || !reply.parent || !hostSet.has(reply.parent) || seen.has(reply.shortname))
					continue;
				seen.add(reply.shortname);
				const list = byHost.get(reply.parent) ?? [];
				list.push(reply);
				byHost.set(reply.parent, list);
			}
			offset += rows.length;
			if (rows.length === 0) break;
			if (total === null ? rows.length < REPLY_BATCH : offset >= total) break;
		}
	}
	return byHost;
}

/**
 * Reads reply counts and last-reply dates for a slice of threads under `subpath` (one aggregation
 * per STATS_CHUNK threads). Mutates `t.replies` and `t.lastReply`.
 * @param {Client} client
 * @param {string} subpath category folder or `/c`
 * @param {Thread[]} threads
 */
async function fillReplyStats(client, subpath, threads) {
	for (let i = 0; i < threads.length; i += STATS_CHUNK) {
		const chunk = threads.slice(i, i + STATS_CHUNK);
		const { records: rows } = await client.query({
			type: 'aggregation',
			subpath,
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
}

/**
 * Reads settings and public categories (two requests). Shared by full-forum runs and single-route
 * SSR (`montada-serve` and edge adapters).
 * @param {Client} client
 * @returns {Promise<SiteMeta>}
 */
export async function readSiteMeta(client) {
	const entry = await client.entry('/settings', 'forum', { attachments: true });
	if (!entry || !entry.payload?.body || typeof entry.payload.body !== 'object') {
		throw new Error('no /settings/forum entry: the forum is not installed, or the space is wrong');
	}
	const settings = toSettings(entry);
	const closed = settings.requireLogin || !settings.seo.allow_indexing;
	if (closed) {
		return { settings, closed: true, categories: [], publicCategories: [] };
	}
	const { records } = await client.query({
		subpath: '/categories',
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['category'],
		retrieve_json_payload: true,
		limit: 1000
	});
	const categories = treeOrder(
		records.map(toCategory).filter((/** @type {Category | null} */ c) => c !== null)
	);
	const publicCategories = categories.filter(
		(c) => isShortname(c.key) && PUBLIC_TIERS.includes(c.tier) && visitorCanRead(c.tier, false)
	);
	return { settings, closed: false, categories, publicCategories };
}

/**
 * Reads `/settings/pages` when at least one page is flagged written.
 * @param {Client} client
 * @param {Settings} settings
 * @returns {Promise<Pages>}
 */
export async function readForumPages(client, settings) {
	if (!FORUM_PAGE_KEYS.some((k) => settings.pages[k])) return toPages(null);
	return toPages(await client.entry('/settings', 'pages'));
}

/**
 * @typedef {object} ReadOptions
 * @property {number} maxThreads at most this many threads in all (categories in order, each newest
 *   first: past it, the rest are left out)
 * @property {number | null} [replies] max top-level replies read per thread across all pages
 *   (default DEFAULT_MAX_REPLIES; 0 skips reply reads)
 * @property {(msg: string) => void} [warn]
 */

/**
 * The forum as a visitor reads it (for full snapshot generation, sitemaps, and RSS feeds).
 * @param {Client} client
 * @param {ReadOptions} o
 * @returns {Promise<Forum>}
 */
export async function readForum(client, o) {
	const warn = o.warn ?? (() => {});
	const replyCap = typeof o.replies === 'number' ? o.replies : DEFAULT_MAX_REPLIES;
	const meta = await readSiteMeta(client);
	/** @type {Map<string, Map<string, Reply[]>>} */
	const sideReplies = new Map();
	/** @type {Map<string, Reply>} */
	const acceptedReplies = new Map();
	/** @type {Forum} */
	const forum = {
		settings: meta.settings,
		closed: meta.closed,
		pages: toPages(null),
		categories: meta.categories,
		publicCategories: meta.publicCategories,
		threads: [],
		replies: new Map(),
		sideReplies,
		acceptedReplies,
		names: new Map(),
		truncated: false
	};
	if (forum.closed) return forum;

	forum.pages = await readForumPages(client, forum.settings);

	// the threads, newest first, each category in turn
	for (const cat of forum.publicCategories) {
		/** @type {Thread[]} */
		const own = [];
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
				const t = toThread(r, cat, forum.settings.qaTypes);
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
		await fillReplyStats(client, categoryFolder(cat), own);

		// top-level replies (the main list), paginated for long threads, batched for short ones
		for (const b of replyBatches(own, replyCap)) {
			if (b.alone) {
				const t = b.threads[0];
				const folder = threadFolder(t);
				/** @type {Reply[]} */
				const list = [];
				const seenR = new Set();
				for (let offset = 0; list.length < b.limit;) {
					const take = Math.min(REPLY_BATCH, b.limit - list.length);
					const { records: rows, total } = await client.query({
						subpath: folder,
						exact_subpath: true,
						filter_types: ['content'],
						filter_schema_names: ['reply'],
						search: `@payload.body.parent:null ${NOT_DELETED}`,
						sort_by: 'created_at',
						sort_type: 'ascending',
						retrieve_json_payload: true,
						retrieve_total: offset === 0,
						limit: take,
						offset
					});
					for (const r of rows) {
						const reply = toReply(r);
						if (!reply || seenR.has(reply.shortname)) continue;
						seenR.add(reply.shortname);
						if (list.length < b.limit) list.push(reply);
					}
					offset += rows.length;
					if (rows.length === 0) break;
					if (total === null ? rows.length < take : offset >= total) break;
				}
				if (list.length) forum.replies.set(folder, list);
			} else {
				const { records: rows } = await client.query({
					subpath: categoryFolder(cat),
					exact_subpath: false,
					filter_types: ['content'],
					filter_schema_names: ['reply'],
					search:
						`@subpath:${b.threads.map(threadFolder).join('|')} ` +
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
					if (list.length < replyCap) list.push(reply);
					forum.replies.set(at, list);
				}
			}
		}

		// side replies for loaded top-level replies (skipped when every reply is already top-level)
		if (replyCap > 0) {
			for (const t of own) {
				const folder = threadFolder(t);
				const main = forum.replies.get(folder) ?? [];
				if (!main.length || t.replies <= main.length) continue;
				const sides = await readSideReplies(
					client,
					folder,
					main.map((r) => r.shortname)
				);
				if (sides.size) sideReplies.set(folder, sides);
			}
		}

		// Q&A accepted answers: resolve from loaded replies, else fetch the single entry
		for (const t of own) {
			if (!t.qa || !t.acceptedReply) continue;
			const folder = threadFolder(t);
			const main = forum.replies.get(folder) ?? [];
			const found = main.find((r) => r.shortname === t.acceptedReply);
			if (found) {
				acceptedReplies.set(folder, found);
				continue;
			}
			const raw = await client.entry(folder, t.acceptedReply);
			const parsed = raw ? toReply(bareEntryAsRecord(raw, folder)) : null;
			if (parsed) acceptedReplies.set(folder, parsed);
		}
	}

	// display names: the authors of every post, reply, side reply and accepted answer shown
	/** @type {Set<string>} */
	const authors = new Set(forum.threads.map((t) => t.owner));
	for (const list of forum.replies.values()) for (const r of list) authors.add(r.owner);
	for (const byHost of sideReplies.values())
		for (const list of byHost.values()) for (const r of list) authors.add(r.owner);
	for (const acc of acceptedReplies.values()) authors.add(acc.owner);
	forum.names = await readNames(client, authors);

	if (forum.truncated) warn(`more than ${o.maxThreads} threads: the oldest are left out`);
	return forum;
}

/* ------------------------------------------------------------------ single-route readers */

/**
 * Reads one public thread and its requested page of replies + side replies (for `montada-serve`
 * and edge adapters). Returns null when the category or thread does not exist, is deleted, or is
 * not public (→ real HTTP 404). Returns `{ redirectPage }` when `pageNum` is past the last page
 * (→ real HTTP 301).
 * @param {Client} client
 * @param {SiteMeta} meta
 * @param {string} catKey
 * @param {string} shortname
 * @param {number} [pageNum]
 */
export async function readSingleThread(client, meta, catKey, shortname, pageNum = 1) {
	const cat = meta.publicCategories.find((c) => c.key === catKey);
	if (!cat || !isShortname(shortname)) return null;
	const folder = categoryFolder(cat);
	const raw = await client.entry(folder, shortname);
	if (!raw) return null;
	const t = toThread(bareEntryAsRecord(raw, folder), cat, meta.settings.qaTypes);
	if (!t) return null;

	const tFolder = threadFolder(t);
	const pageSize = meta.settings.repliesPerPage;
	const requested = Number.isInteger(pageNum) && pageNum > 1 ? pageNum : 1;

	// total non-deleted replies (top-level + side) & last reply
	await fillReplyStats(client, folder, [t]);

	// top-level replies for this page + exact top-level count
	const { records: rows, total } = await client.query({
		subpath: tFolder,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		search: `@payload.body.parent:null ${NOT_DELETED}`,
		sort_by: 'created_at',
		sort_type: 'ascending',
		retrieve_json_payload: true,
		retrieve_total: true,
		limit: pageSize,
		offset: (requested - 1) * pageSize
	});
	const pageReplies = rows.map(toReply).filter((/** @type {Reply | null} */ r) => r !== null);
	const topLevelTotal = total !== null ? total : (requested - 1) * pageSize + pageReplies.length;
	const totalPages = Math.max(1, Math.ceil(topLevelTotal / pageSize));
	if (requested > totalPages) {
		return { redirectPage: totalPages, thread: t, cat, totalPages };
	}

	/** @type {Map<string, Reply[]>} */
	const sideReplies =
		pageReplies.length && t.replies > topLevelTotal
			? await readSideReplies(
					client,
					tFolder,
					pageReplies.map((r) => r.shortname)
				)
			: new Map();

	/** @type {Reply | null} */
	let acceptedReply = null;
	if (t.qa && t.acceptedReply) {
		acceptedReply = pageReplies.find((r) => r.shortname === t.acceptedReply) ?? null;
		if (!acceptedReply) {
			const accRaw = await client.entry(tFolder, t.acceptedReply);
			acceptedReply = accRaw ? toReply(bareEntryAsRecord(accRaw, tFolder)) : null;
		}
	}

	const authors = new Set([t.owner]);
	for (const r of pageReplies) authors.add(r.owner);
	for (const list of sideReplies.values()) for (const r of list) authors.add(r.owner);
	if (acceptedReply) authors.add(acceptedReply.owner);
	const names = await readNames(client, authors);

	return {
		redirectPage: null,
		thread: t,
		cat,
		page: requested,
		totalPages,
		topLevelTotal,
		replies: pageReplies,
		sideReplies,
		acceptedReply,
		names
	};
}

/**
 * Reads one page of a public category (pinned first on page 1, then newest). Returns null when
 * the category is missing or not public (→ HTTP 404); `{ redirectPage }` when `pageNum` is past
 * the last page (→ HTTP 301).
 * @param {Client} client
 * @param {SiteMeta} meta
 * @param {string} catKey
 * @param {number} [pageNum]
 * @param {number} [pageSize]
 */
export async function readSingleCategory(client, meta, catKey, pageNum = 1, pageSize = 30) {
	const cat = meta.publicCategories.find((c) => c.key === catKey);
	if (!cat) return null;
	const requested = Number.isInteger(pageNum) && pageNum > 1 ? pageNum : 1;
	const folder = categoryFolder(cat);
	let res;
	try {
		res = await client.query({
			subpath: folder,
			exact_subpath: true,
			filter_types: ['content'],
			search: `${THREAD_ONLY} ${NOT_DELETED}`,
			sort_by: 'created_at',
			sort_type: 'descending',
			retrieve_json_payload: true,
			retrieve_total: true,
			limit: pageSize,
			offset: (requested - 1) * pageSize
		});
	} catch (e) {
		if (isMissing(e)) {
			return {
				redirectPage: requested > 1 ? 1 : null,
				cat,
				page: requested,
				totalPages: 1,
				threads: /** @type {Thread[]} */ ([]),
				names: new Map()
			};
		}
		throw e;
	}
	const threads = res.records
		.map((r) => toThread(r, cat, meta.settings.qaTypes))
		.filter((/** @type {Thread | null} */ t) => t !== null);
	if (requested === 1) {
		threads.sort(
			(a, b) => Number(b.pinned) - Number(a.pinned) || b.created.getTime() - a.created.getTime()
		);
	}
	const total = res.total !== null ? res.total : (requested - 1) * pageSize + threads.length;
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	if (requested > totalPages) {
		return {
			redirectPage: totalPages,
			cat,
			page: requested,
			totalPages,
			threads: /** @type {Thread[]} */ ([]),
			names: new Map()
		};
	}
	if (threads.length) await fillReplyStats(client, folder, threads);
	const names = await readNames(
		client,
		threads.map((t) => t.owner)
	);
	return { redirectPage: null, cat, page: requested, totalPages, threads, names };
}

/**
 * Reads newest public threads across all public tiers for the home page (at most 1 query per
 * active public tier + 1 stats query + 1 profile query).
 * @param {Client} client
 * @param {SiteMeta} meta
 * @param {number} [limit]
 */
export async function readHomeThreads(client, meta, limit = 30) {
	const catByKey = new Map(meta.publicCategories.map((c) => [c.key, c]));
	const tiers = [...new Set(meta.publicCategories.map((c) => c.tier))];
	/** @type {Thread[]} */
	const threads = [];
	for (const tier of tiers) {
		let res;
		try {
			res = await client.query({
				subpath: `/c/${tier}`,
				exact_subpath: false,
				filter_types: ['content'],
				search: `${THREAD_ONLY} ${NOT_DELETED}`,
				sort_by: 'created_at',
				sort_type: 'descending',
				retrieve_json_payload: true,
				limit
			});
		} catch (e) {
			if (isMissing(e)) continue;
			throw e;
		}
		for (const r of res.records) {
			const parts = slash(str(r?.subpath)).split('/').filter(Boolean);
			if (parts.length !== 3 || parts[0] !== 'c' || parts[1] !== tier) continue;
			const cat = catByKey.get(parts[2]);
			if (!cat) continue;
			const t = toThread(r, cat, meta.settings.qaTypes);
			if (t) threads.push(t);
		}
	}
	threads.sort((a, b) => b.created.getTime() - a.created.getTime());
	const top = threads.slice(0, limit);
	if (top.length) await fillReplyStats(client, '/c', top);
	const names = await readNames(
		client,
		top.map((t) => t.owner)
	);
	return { threads: top, names };
}

/**
 * Reads public threads carrying `tag` across public tiers.
 * @param {Client} client
 * @param {SiteMeta} meta
 * @param {string} tag
 * @param {number} [limit]
 */
export async function readSingleTag(client, meta, tag, limit = 50) {
	if (!isSafeTag(tag)) return { threads: /** @type {Thread[]} */ ([]), total: 0, names: new Map() };
	const catByKey = new Map(meta.publicCategories.map((c) => [c.key, c]));
	const tiers = [...new Set(meta.publicCategories.map((c) => c.tier))];
	/** @type {Thread[]} */
	const threads = [];
	let total = 0;
	for (const tier of tiers) {
		let res;
		try {
			res = await client.query({
				subpath: `/c/${tier}`,
				exact_subpath: false,
				filter_types: ['content'],
				search: `${THREAD_ONLY} ${NOT_DELETED} @payload.body.tags:${tag}`,
				sort_by: 'created_at',
				sort_type: 'descending',
				retrieve_json_payload: true,
				retrieve_total: true,
				limit
			});
		} catch (e) {
			if (isMissing(e)) continue;
			throw e;
		}
		let matched = 0;
		for (const r of res.records) {
			const parts = slash(str(r?.subpath)).split('/').filter(Boolean);
			if (parts.length !== 3 || parts[0] !== 'c' || parts[1] !== tier) continue;
			const cat = catByKey.get(parts[2]);
			if (!cat) continue;
			const t = toThread(r, cat, meta.settings.qaTypes);
			if (t) {
				threads.push(t);
				matched++;
			}
		}
		total += res.total !== null ? res.total : matched;
	}
	threads.sort((a, b) => b.created.getTime() - a.created.getTime());
	const sliced = threads.slice(0, limit);
	if (sliced.length) await fillReplyStats(client, '/c', sliced);
	const names = await readNames(
		client,
		sliced.map((t) => t.owner)
	);
	return { threads: sliced, total: Math.max(total, sliced.length), names };
}

/**
 * Reads public threads carrying an event across public tiers.
 * @param {Client} client
 * @param {SiteMeta} meta
 * @param {number} [limit]
 */
export async function readPublicEvents(client, meta, limit = 50) {
	if (!meta.settings.eventsEnabled) {
		return { threads: /** @type {Thread[]} */ ([]), names: new Map() };
	}
	const catByKey = new Map(meta.publicCategories.map((c) => [c.key, c]));
	const tiers = [...new Set(meta.publicCategories.map((c) => c.tier))];
	/** @type {Thread[]} */
	const threads = [];
	for (const tier of tiers) {
		let res;
		try {
			res = await client.query({
				subpath: `/c/${tier}`,
				exact_subpath: false,
				filter_types: ['content'],
				search: `${THREAD_ONLY} ${NOT_DELETED} -@payload.body.event:null`,
				sort_by: 'created_at',
				sort_type: 'descending',
				retrieve_json_payload: true,
				limit
			});
		} catch (e) {
			if (isMissing(e)) continue;
			throw e;
		}
		for (const r of res.records) {
			const parts = slash(str(r?.subpath)).split('/').filter(Boolean);
			if (parts.length !== 3 || parts[0] !== 'c' || parts[1] !== tier) continue;
			const cat = catByKey.get(parts[2]);
			if (!cat) continue;
			const t = toThread(r, cat, meta.settings.qaTypes);
			if (t && t.event) threads.push(t);
		}
	}
	const now = Date.now();
	const upcoming = threads
		.filter((t) => /** @type {ThreadEvent} */ (t.event).until >= now)
		.sort(
			(a, b) =>
				/** @type {ThreadEvent} */ (a.event).start - /** @type {ThreadEvent} */ (b.event).start
		);
	const past = threads
		.filter((t) => /** @type {ThreadEvent} */ (t.event).until < now)
		.sort(
			(a, b) =>
				/** @type {ThreadEvent} */ (b.event).start - /** @type {ThreadEvent} */ (a.event).start
		);
	const ordered = [...upcoming, ...past].slice(0, limit);
	if (ordered.length) await fillReplyStats(client, '/c', ordered);
	const names = await readNames(
		client,
		ordered.map((t) => t.owner)
	);
	return { threads: ordered, names };
}

/**
 * Lightweight sitemap reader for `montada-serve` and edge runtimes: fetches public threads,
 * reply stats, and exact top-level reply counts ONLY for threads with more than `repliesPerPage`
 * total replies (zero reply body transfers).
 * @param {Client} client
 * @param {SiteMeta} meta
 * @param {number} [maxThreads]
 */
export async function readSitemapData(client, meta, maxThreads = 10_000) {
	if (meta.closed) {
		return {
			pages: toPages(null),
			threads: /** @type {Thread[]} */ ([]),
			topLevelCounts: /** @type {Map<string, number>} */ (new Map())
		};
	}
	const pages = await readForumPages(client, meta.settings);
	/** @type {Thread[]} */
	const threads = [];
	for (const cat of meta.publicCategories) {
		/** @type {Thread[]} */
		const own = [];
		const seen = new Set();
		for (let offset = 0; ;) {
			const room = maxThreads - threads.length - own.length;
			if (room <= 0) break;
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
				if (isMissing(e)) break;
				throw e;
			}
			for (const r of page.records) {
				const t = toThread(r, cat, meta.settings.qaTypes);
				if (!t || !isShortname(t.shortname) || seen.has(t.shortname)) continue;
				seen.add(t.shortname);
				own.push(t);
			}
			offset += page.records.length;
			if (page.records.length === 0) break;
			if (page.total === null ? page.records.length < limit : offset >= page.total) break;
		}
		if (own.length) {
			await fillReplyStats(client, categoryFolder(cat), own);
			threads.push(...own);
		}
	}
	const pageSize = meta.settings.repliesPerPage;
	const multi = threads.filter((t) => t.replies > pageSize);
	/** @type {Map<string, number>} */
	const topLevelCounts = new Map();
	for (let i = 0; i < multi.length; i += STATS_CHUNK) {
		const chunk = multi.slice(i, i + STATS_CHUNK);
		const { records: rows } = await client.query({
			type: 'aggregation',
			subpath: '/c',
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: `@subpath:${chunk.map(threadFolder).join('|')} @payload.body.parent:null ${NOT_DELETED}`,
			sort_by: 'subpath',
			sort_type: 'ascending',
			aggregation_data: {
				group_by: ['subpath'],
				reducers: [{ reducer_name: 'count', alias: 'n' }]
			},
			limit: chunk.length
		});
		for (const r of rows) {
			const a = r?.attributes ?? {};
			const n = Number(a.n ?? 0);
			if (typeof a.subpath === 'string' && Number.isFinite(n) && n >= 0) {
				topLevelCounts.set(slash(a.subpath), n);
			}
		}
	}
	return { pages, threads, topLevelCounts };
}
