// montada_automod: the forum's auto-moderation rules (Admin › Settings › Auto-moderation),
// applied by dmart to every post written in a category, also one sent straight to its API.
//
// dmart 1.8.2 gives a before-hook no post text (on a create the new post isn't stored yet, and
// on an update the stored one is still the old one), so this is an after-hook that runs to its
// end before dmart answers the write (`concurrent: false`), and before montada_follow (a lower
// ordinal):
// - a new thread or reply by a member (not staff) with a blocked word is deleted: the writer's
//   create answers success, and the post is gone when the app reads it back (it then says why
//   and keeps the draft);
// - a new one with a held word, or with a link by a member with fewer than N posts, is moved into
//   its author's approval-queue folder (/pending/<author>/<category>[/<thread>]) with the reason
//   (`held`: 'words' or 'links') for the staff who review it, when the forum has the queue;
// - an edit that brings a blocked word into a post's title or text (one they didn't hold before)
//   is undone: the title and text it changed get back what they were before it (from dmart's
//   history of the post; only when the newest record is that edit and the post still holds it);
// - a post's `deleted` flag changes none of this (its writer sets and clears it), and an update
//   that clears it (the event's `history_diff`) is judged as a new post: all the rules.
// Words are matched in a post's title and text, whole words, case- and accent-insensitive with
// dmart's search normalization (Arabic diacritics, alef forms, ى/ي, ة/ه, digits); a trailing `*`
// matches words that start so. The rules (/automod/rules) are read with `load_entry` and trusted
// for as long as the forum's settings are; nothing happens before "Update forum" wrote
// /settings/automod_ready. The deletes and moves are made over REST as the forum's jobs account
// (a `get_token` bot: the forum admin role, which covers `c`, plus the queue's create grant and
// a history read); the queue's reason and an undone edit are written with `save_entry`, which
// fires no hook, so nothing here judges its own writes.
//
// It fails open: whatever it can't establish (an unreadable entry, account or rule set, a token
// refused) lets the post stand. A delete or move dmart refuses answers an error, so dmart's
// outbox delivers the event again later.
import { isShortname, isThreadSchema, postPlace } from './forum.mjs';
import { mayModerate } from './guard.mjs';

export const VERSION = '1.0.0';
const OK = Object.freeze({ status: 'ok' });

/** The marker "Update forum" writes once the rules' folder, schema and grants are in place. */
export const AUTOMOD_READY = 'automod_ready';
/** The approval queue's marker: without the queue, holds don't apply. */
export const QUEUE_READY = 'queue_ready';
/** Where the rules are (model/automod.ts). */
export const RULES_SUBPATH = '/automod';
export const RULES_SHORTNAME = 'rules';
/** The bounds of "links from members with fewer than N posts". */
export const LINKS_MIN = 1;
export const LINKS_MAX = 50;
/** How long the rules are trusted when montada.json says nothing (context.mjs SETTINGS_TTL_MS). */
const RULES_TTL_MS = 5_000;

/* ------------------------------------------------------------------ words */

/**
 * The digit a decimal digit of any script stands for (dmart folds them to ASCII). Unicode keeps
 * each script's digits as runs of ten, some runs back to back (the mathematical digits).
 * @param {string} c one code point of category Nd
 */
function digitValue(c) {
	let cp = /** @type {number} */ (c.codePointAt(0));
	let n = 0;
	while (n < 60 && /\p{Nd}/u.test(String.fromCodePoint(cp - 1))) {
		cp--;
		n++;
	}
	return n % 10;
}

/** dmart's letter folds (TextSearch.Fold): the Arabic letters people use interchangeably. */
function fold(/** @type {string} */ c) {
	if (c === 'ٱ') return 'ا';
	if (c === 'ى' || c === 'ی') return 'ي';
	if (c === 'ة') return 'ه';
	if (c === 'ک') return 'ك';
	if (c.codePointAt(0) >= 128 && /\p{Nd}/u.test(c)) return String(digitValue(c));
	return c;
}

const MARK = /[\p{Mn}\p{Mc}\p{Me}\p{Cf}]/u;
const WORD_CHAR = /[\p{L}\p{Nd}]/u;

/**
 * `text` as dmart's search reads it (csdmart TextSearch.Normalize): lowercase words separated by
 * single spaces; accents and Arabic diacritics dropped, the alef forms, ى/ی and ي, ة and ه, ک and
 * ك made one, every digit ASCII, tatweel ignored, anything not a letter or digit a separator.
 * @param {unknown} text
 */
export function normalizeText(text) {
	if (typeof text !== 'string' || !text) return '';
	let out = '';
	let pendingSpace = false;
	for (const raw of text.normalize('NFD')) {
		// ئ and ؤ stay whole (only the alef forms lose their hamza)
		if (raw === 'ٔ' && out && !pendingSpace && (out.endsWith('ي') || out.endsWith('و'))) {
			out = out.slice(0, -1) + (out.endsWith('ي') ? 'ئ' : 'ؤ');
			continue;
		}
		if (MARK.test(raw) || raw === 'ـ') continue;
		const c = fold(raw);
		if (WORD_CHAR.test(c)) {
			if (pendingSpace && out) out += ' ';
			pendingSpace = false;
			out += c.toLowerCase();
		} else pendingSpace = true;
	}
	return out;
}

/** The words of `text` (normalizeText), [] for none. */
export const wordsOf = (/** @type {unknown} */ text) => {
	const n = normalizeText(text);
	return n ? n.split(' ') : [];
};

/**
 * @typedef {object} WordRule one line of a word list
 * @property {string} line the line as the admin wrote it (trimmed)
 * @property {string[]} words its words, normalized (a line may be a phrase)
 * @property {boolean} prefix a trailing `*`: the last word matches words that start with it
 */

/** Lines a word list keeps at most, and characters a line. */
export const MAX_WORDS = 1000;
export const MAX_WORD_LENGTH = 100;

/**
 * A stored word list as rules: one per line (blank lines and lines with no word left out, and
 * duplicates once).
 * @param {unknown} lines
 * @returns {WordRule[]}
 */
export function parseWordList(lines) {
	if (!Array.isArray(lines)) return [];
	/** @type {WordRule[]} */
	const out = [];
	const seen = new Set();
	for (const raw of lines.slice(0, MAX_WORDS)) {
		if (typeof raw !== 'string') continue;
		const line = raw.trim().slice(0, MAX_WORD_LENGTH);
		const prefix = /\*\s*$/.test(line);
		const words = wordsOf(line.replace(/\*+\s*$/, ''));
		if (!words.length) continue;
		const key = `${prefix ? '*' : ''}${words.join(' ')}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ line, words, prefix });
	}
	return out;
}

/**
 * The rules of `rules` that `text` holds, as their lines (whole words; a phrase as consecutive
 * words; a prefix rule's last word as the start of a word).
 * @param {unknown} text @param {readonly WordRule[]} rules
 * @returns {string[]}
 */
export function matchWords(text, rules) {
	if (!rules.length) return [];
	const words = wordsOf(text);
	if (!words.length) return [];
	const set = new Set(words);
	/** @type {string[]} */
	const hits = [];
	for (const r of rules) {
		const k = r.words.length;
		if (k === 1 && !r.prefix) {
			if (set.has(r.words[0])) hits.push(r.line);
			continue;
		}
		const last = r.words[k - 1];
		for (let i = 0; i + k <= words.length; i++) {
			let ok = true;
			for (let j = 0; j < k - 1 && ok; j++) ok = words[i + j] === r.words[j];
			if (ok && (r.prefix ? words[i + k - 1].startsWith(last) : words[i + k - 1] === last)) {
				hits.push(r.line);
				break;
			}
		}
	}
	return hits;
}

/** A web link: `http://` or `https://` followed by something, or a word starting `www.`. */
const LINK = /\bhttps?:\/\/\S|(?:^|[\s(<[*_>"'])www\.[^\s.]/i;

/** Whether `text` holds a link. */
export const hasLink = (/** @type {unknown} */ text) => typeof text === 'string' && LINK.test(text);

/** The text the rules read in a post's body: its title (a thread's) and its text. */
export function postText(/** @type {any} */ body) {
	const title = typeof body?.title === 'string' ? body.title : '';
	const text = typeof body?.body === 'string' ? body.body : '';
	return title ? `${title}\n${text}` : text;
}

/**
 * @typedef {object} Rules the forum's rules, ready to match
 * @property {WordRule[]} blocked
 * @property {WordRule[]} held
 * @property {number | null} linksMinPosts posts a member needs before its links aren't held (null: off)
 */

/** The stored rules body (/automod/rules) as Rules; null when it holds none. */
export function compileRules(/** @type {any} */ body) {
	if (!body || typeof body !== 'object') return null;
	const n = body.links_min_posts;
	/** @type {Rules} */
	const r = {
		blocked: parseWordList(body.blocked),
		held: parseWordList(body.held),
		linksMinPosts: Number.isInteger(n) && n >= LINKS_MIN && n <= LINKS_MAX ? n : null
	};
	return r.blocked.length || r.held.length || r.linksMinPosts !== null ? r : null;
}

/**
 * What the rules say of a new post (pure): 'blocked', 'words' (held for a word), 'links' (held
 * for a link by a newcomer) or null (it stands). `priorPosts` is asked only when the links rule
 * applies (the post has a link and the rule is on); null from it means "can't tell" (not held).
 * @param {{ rules: Rules, body: any, queue: boolean,
 *   priorPosts: () => Promise<number | null> }} i
 * @returns {Promise<'blocked' | 'words' | 'links' | null>}
 */
export async function judgeNew(i) {
	const text = postText(i.body);
	if (matchWords(text, i.rules.blocked).length) return 'blocked';
	if (!i.queue) return null;
	if (matchWords(text, i.rules.held).length) return 'words';
	if (i.rules.linksMinPosts !== null && hasLink(text)) {
		const n = await i.priorPosts();
		if (n !== null && n < i.rules.linksMinPosts) return 'links';
	}
	return null;
}

/**
 * What the post's latest change did to its title and text, from dmart's history of the post
 * (pure): the newest record (the update being judged), as { title?, body? } of the values before
 * it (`old`, '' for one that wasn't there) and after it (`changed`). Null when that record
 * touches neither: an older text edit is never this update's.
 * @param {any[]} records history records (`attributes.diff`, `attributes.timestamp`)
 * @returns {{ old: Record<string, string>, changed: Record<string, string> } | null}
 */
export function lastTextChange(records) {
	let best = null;
	let bestAt = '';
	for (const r of Array.isArray(records) ? records : []) {
		const diff = r?.attributes?.diff;
		if (!diff || typeof diff !== 'object') continue;
		const at = String(r?.attributes?.timestamp ?? '');
		if (best === null || at > bestAt) {
			best = diff;
			bestAt = at;
		}
	}
	if (!best) return null;
	if (!('payload.body.body' in best) && !('payload.body.title' in best)) return null;
	/** @type {Record<string, string>} */
	const old = {};
	/** @type {Record<string, string>} */
	const changed = {};
	for (const k of ['title', 'body']) {
		const d = best[`payload.body.${k}`];
		if (!d || typeof d !== 'object') continue;
		old[k] = typeof d.old === 'string' ? d.old : '';
		changed[k] = typeof d.new === 'string' ? d.new : '';
	}
	return { old, changed };
}

/**
 * Whether a change brought a blocked word (pure): one its new title or text holds that the old
 * one didn't. A word the post already held is not this edit's doing.
 * @param {{ old: Record<string, string>, changed: Record<string, string> }} change
 * @param {Rules} rules
 */
export function broughtBlocked(change, rules) {
	return Object.entries(change.changed).some(([k, text]) => {
		const before = new Set(matchWords(change.old[k] ?? '', rules.blocked));
		return matchWords(text, rules.blocked).some((w) => !before.has(w));
	});
}

/**
 * Whether an update event shows a deleted post again (pure): its `history_diff` (dmart's
 * {path: {old, new}} of the write) takes `payload.body.deleted` from true to unset or false.
 * @param {any} e
 */
export function undeletes(e) {
	const d = e?.attributes?.history_diff?.['payload.body.deleted'];
	return !!d && typeof d === 'object' && d.old === true && d.new !== true;
}

/* ------------------------------------------------------------------ the hook */

/** @type {WeakMap<object, { at: number, rules: Rules | null }>} */
const rulesCache = new WeakMap();

/** The forum's rules (/automod/rules), cached as the settings are; null without any. */
async function rulesOf(/** @type {import('./context.mjs').Ctx} */ ctx) {
	const ttl =
		typeof ctx.conf?.settings_ttl_ms === 'number' ? ctx.conf.settings_ttl_ms : RULES_TTL_MS;
	const hit = rulesCache.get(ctx);
	if (hit && ctx.now() - hit.at < ttl) return hit.rules;
	const e = await ctx.loadEntry(RULES_SUBPATH, RULES_SHORTNAME);
	const rules = compileRules(e?.payload?.body);
	rulesCache.set(ctx, { at: ctx.now(), rules });
	return rules;
}

/** `/a/b/` → 'a/b' (how /managed/request names a folder). */
const bare = (/** @type {string} */ s) => String(s).replace(/^\/+|\/+$/g, '');

/** A dmart answer that is not a success, as one line for the log. */
const why = (/** @type {any} */ r) =>
	JSON.stringify(r?.error?.info?.[0]?.failed?.[0] ?? r?.error ?? r).slice(0, 300);

/**
 * @param {any} e @param {import('./context.mjs').Ctx} ctx
 * @returns {Promise<{ status: string, message?: string }>}
 */
async function hook(e, ctx) {
	if (!e || e.space_name !== ctx.space || e.resource_type !== 'content') return OK;
	const create = e.action_type === 'create';
	if (!create && e.action_type !== 'update') return OK;
	const at = postPlace(e.subpath);
	if (!at || !isShortname(e.shortname)) return OK;
	if (at.thread !== null && !isShortname(at.thread)) return OK;
	const schema = String(e.schema_shortname ?? '');
	if (at.thread === null ? !isThreadSchema(schema) : schema !== 'reply') return OK;
	try {
		if (!(await ctx.marker(AUTOMOD_READY))) return OK;
		const rules = await rulesOf(ctx);
		if (!rules) return OK;
		// a post is judged whatever its `deleted` flag (its writer sets and clears it), and one
		// an update shows again is judged as a new post: all the rules, holds included
		const asNew = create || undeletes(e);
		// an edit can only bring a blocked word
		if (!asNew && !rules.blocked.length) return OK;
		const folder = `/${bare(e.subpath)}`;
		const post = await ctx.loadEntry(folder, e.shortname);
		const body = post?.payload?.body;
		if (!post || !body || typeof body !== 'object') return OK;
		const text = postText(body);
		// nothing to judge: no blocked word, and (an edit) nothing else applies
		const blocked = matchWords(text, rules.blocked).length > 0;
		if (!asNew && !blocked) return OK;
		if (asNew && !blocked && !rules.held.length && rules.linksMinPosts === null) return OK;

		// staff write freely (whoever wrote this: its author, or a wiki editor)
		const actor = String(e.user_shortname ?? '');
		const user = await ctx.callback('load_user', { shortname: actor });
		if (!user || typeof user !== 'object' || !Array.isArray(user.roles)) return OK;
		const settings = await ctx.settings();
		const staff = mayModerate({
			roles: user.roles,
			space: ctx.space,
			tier: at.tier,
			category: at.category,
			customRoles: settings?.custom_roles
		});
		if (staff) return OK;

		if (!asNew) return undoEdit(ctx, folder, e.shortname, rules);
		const owner = String(post.owner_shortname ?? '');
		if (!isShortname(owner)) return OK;
		/** @type {string | null} */
		let tok = null;
		const verdict = await judgeNew({
			rules,
			body,
			queue: await ctx.marker(QUEUE_READY),
			priorPosts: async () => {
				tok = tok ?? (await ctx.token());
				if (!tok) return null;
				// what the author has in the categories, this post included unless it is deleted
				const r = await ctx.query(
					{
						subpath: '/c',
						filter_types: ['content'],
						search: `@owner_shortname:${owner} -@payload.body.deleted:true`,
						retrieve_total: true,
						limit: 1
					},
					tok
				);
				const total = r?.attributes?.total;
				const self = body.deleted === true ? 0 : 1;
				return r?.status === 'success' && Number.isInteger(total)
					? Math.max(0, total - self)
					: null;
			}
		});
		if (!verdict) return OK;
		tok = tok ?? (await ctx.token());
		if (!tok) return OK; // logged by ctx.token()
		const record = { resource_type: 'content', subpath: bare(folder), shortname: e.shortname };
		if (verdict === 'blocked') {
			const r = await ctx.request('delete', { ...record, attributes: {} }, tok);
			if (r?.status !== 'success') {
				ctx.log(`could not remove ${folder}/${e.shortname} (blocked word): ${why(r)}`);
				return { status: 'error', message: 'automod: removal failed' };
			}
			ctx.log(`removed ${folder}/${e.shortname} by ${owner}: a blocked word`);
			return OK;
		}
		const dest = `pending/${owner}/${at.category}${at.thread ? `/${at.thread}` : ''}`;
		const moved = await ctx.request(
			'move',
			{
				...record,
				attributes: {
					src_subpath: bare(folder),
					src_shortname: e.shortname,
					dest_subpath: dest,
					dest_shortname: e.shortname
				}
			},
			tok
		);
		if (moved?.status !== 'success') {
			ctx.log(`could not hold ${folder}/${e.shortname} (${verdict}): ${why(moved)}`);
			return { status: 'error', message: 'automod: hold failed' };
		}
		// why it waits, for the staff reviewing it (save_entry: no hook fires)
		const waiting = await ctx.loadEntry(`/${dest}`, e.shortname);
		if (waiting?.payload?.body && typeof waiting.payload.body === 'object') {
			const saved = await ctx.callback('save_entry', {
				entry: {
					...waiting,
					payload: { ...waiting.payload, body: { ...waiting.payload.body, held: verdict } }
				}
			});
			if (saved?.code !== 0 && saved !== 0)
				ctx.log(`held ${dest}/${e.shortname} without its reason: ${JSON.stringify(saved)}`);
		}
		ctx.log(`held ${folder}/${e.shortname} by ${owner} for review (${verdict})`);
		return OK;
	} catch (err) {
		ctx.log(
			`could not judge ${String(e.subpath)}/${String(e.shortname)}, let stand: ${String(err)}`
		);
		return OK;
	}
}

/**
 * Gives an edited post back the title and text its last edit changed, when the edit brought a
 * blocked word (save_entry: no hook fires, dmart keeps the change in the post's history).
 * @param {import('./context.mjs').Ctx} ctx @param {string} folder @param {string} shortname
 * @param {Rules} rules
 */
async function undoEdit(ctx, folder, shortname, rules) {
	const tok = await ctx.token();
	if (!tok) return OK;
	const h = await ctx.query(
		{
			type: 'history',
			subpath: folder,
			filter_shortnames: [shortname],
			sort_by: 'timestamp',
			sort_type: 'descending',
			limit: 10
		},
		tok
	);
	// the update being judged is the newest record; one that left the text alone stands
	const change = lastTextChange(h?.records);
	if (!change) return OK;
	const post = await ctx.loadEntry(folder, shortname);
	const body = post?.payload?.body;
	if (!post || !body || typeof body !== 'object') return OK;
	// that record is what the post holds now (else another write came since: leave it)
	if (Object.entries(change.changed).some(([k, v]) => (body[k] ?? '') !== v)) return OK;
	if (!broughtBlocked(change, rules)) return OK;
	const back = { ...body };
	for (const [k, v] of Object.entries(change.old)) back[k] = v;
	const saved = await ctx.callback('save_entry', {
		entry: { ...post, payload: { ...post.payload, body: back } }
	});
	if (saved?.code !== 0 && saved !== 0) {
		ctx.log(`could not undo the edit of ${folder}/${shortname}: ${JSON.stringify(saved)}`);
		return { status: 'error', message: 'automod: undo failed' };
	}
	ctx.log(`undid an edit of ${folder}/${shortname}: a blocked word`);
	return OK;
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: { type: 'hook', version: VERSION },
	hook,
	// a thrown error leaves the post as it is (never redelivered for it)
	failed: () => OK
};
