// montada_jobs: Montada's timed work (round 2, feature 13), from a timer inside its long-lived
// plugin process (dmart starts it with dmart and keeps it while idle: probe §1).
// - Scheduled posts: a member's thread waits in /scheduled/<author>/<category> with its publish
//   time (`payload.body.publish_at`, epoch ms). Once due, the plugin re-checks what dmart would
//   have checked for the author (the account is active and not suspended, the category is there
//   and takes that post type, the author may still start threads in it), stages a copy in its own
//   folder /scheduled/<space>_jobs/<author> (made now, so the published thread is dated when it
//   is published; its pictures copied over under the same names), gives the copy to its author
//   (`assign`) and moves it into its category, or into the approval queue
//   (/pending/<author>/<category>) while the author's posts wait for review. The people it
//   @mentions are told (as the queue's approver tells them; one notice each, named after the
//   scheduled thread, so a run that stopped midway tells them again without telling twice). Then
//   the scheduled one goes. A move in from outside /c counts as a new post for the follow plugin.
//   In a category with slow mode (guard.mjs), a thread due too soon after its author's last post
//   there waits for a later run (the run after is due when it may go), so a member's scheduled
//   threads come out spaced as slow mode spaces their posts; it is never marked failed for it.
//   One that can't be published is marked (`publish_failed`, `publish_error`) for its author's
//   Scheduled list, and left alone; so is a record a member left in /scheduled that is no
//   scheduled thread (above /scheduled/<me>/<category> or deeper, or a time that is no whole
//   number). A run reads on past what it can't mark: no one's records hold up the rest.
// - Suspensions that ended: lifted as an admin's liftSuspension(…, { expired: true }) does
//   (src/lib/forum/suspensions.ts): the forum roles the record names come back, the record goes,
//   the log gets `unsuspend` with `expired`, the member is told. An admin's browser still sweeps
//   too (both are idempotent).
// It works over dmart's REST API as the forum's jobs account (`<space>_jobs`: the forum admin
// role and its own grants), signing in with the password plugins/install.sh set on the host and
// keeps in this folder's credentials.json (a get_token token works only inside an exchange, and
// a quiet forum has none). Nothing happens until "Update forum" has added scheduled posts (the
// `scheduled_ready` marker).
// - Auto-close (round 3, feature 13, autoclose.mjs): after that, each run locks the threads that
//   had nothing new for their category's N days, on its own marker; a failure there is logged
//   and never fails the run (the forum's "Publish later" goes by whether runs work).
//
// Its hook (after-hook, on the forum's frequent writes: posts, replies and reactions in /c, the
// scheduled folders, the suspension records, the categories) only wakes the timer, so a crashed
// process comes back with the next write (dmart respawns a plugin only for an exchange), and a
// "Publish now", a new scheduled post or a category's new auto-close setting is looked at within
// a second. Every run writes state.json (when, and
// whether it could sign in and work), which montada_api's status reports: the forum shows
// "Publish later" only while the jobs run.
import { renameSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	AUTOMOD_READY,
	QUEUE_READY,
	RULES_SHORTNAME,
	RULES_SUBPATH,
	compileRules,
	judgeNew
} from './automod.mjs';
import { createAutoClose } from './autoclose.mjs';
import { excerpt } from './excerpt.mjs';
import { QUIET_TIERS, TIERS, featuresOf, isShortname, threadKey } from './forum.mjs';
import { SLOW_MODE_READY, mayModerate, secondsLeft, slowSeconds } from './guard.mjs';

export const VERSION = '1.0.0';
/** The timer: one run a minute at least. */
export const TICK_MS = 60_000;
/** The first run after the process starts. */
export const FIRST_RUN_MS = 2_000;
/** A run that failed (dmart still starting, say) is tried again this soon. */
export const RETRY_MS = 10_000;
/** A hook wakes the timer this long after the write (writes in a burst make one run). */
export const WAKE_MS = 750;
/** A run that something is due before the next tick starts this long after its time. */
const DUE_SLACK_MS = 250;
/** Scheduled posts published per run at most (the next run takes the rest), and read per query. */
export const DUE_PAGE = 20;
/**
 * Due records read per run at most: stopped there, the next run reads on from where it stopped
 * (and the one after the end, from the start again).
 */
export const DUE_SCAN = 100;
/** Suspension records read per query. */
export const SUSPENSIONS_PAGE = 100;
/** Suspension records read per run at most. */
export const SUSPENSIONS_SCAN = 1000;
/** Attempts at publishing one post (a picture that won't copy) before it is marked failed. */
export const MAX_ATTEMPTS = 5;
/** One REST call may take this long. */
const REST_TIMEOUT_MS = 20_000;
/** What the forum keeps in state.json for montada_api. */
export const STATE_FILE = 'state.json';
/** The marker "Update forum" writes once scheduled posts are in place (paths.ts SCHEDULED_READY). */
export const SCHEDULED_READY = 'scheduled_ready';
const OK = Object.freeze({ status: 'ok' });

/** The jobs account of a forum space (names.ts jobsAccount). */
export const jobsAccount = (/** @type {string} */ space) => `${space}_jobs`;

/** Every scheduled-post body key the published copy leaves out. */
export const SCHEDULE_KEYS = Object.freeze(['publish_at', 'publish_failed', 'publish_error']);

/**
 * Why a due post can't be published (its `publish_error`): the record is not one the forum made
 * (`malformed`), its author's account is gone, deactivated or suspended, its category is gone,
 * no longer takes its post type, its author may no longer start threads there, or it holds a
 * word the forum's auto-moderation blocks (`blocked`).
 * @typedef {'malformed' | 'author_gone' | 'author_inactive' | 'suspended' | 'category_gone'
 *   | 'post_type' | 'not_allowed' | 'blocked' | 'failed'} PublishRefusal
 */

/* ------------------------------------------------------------------ pure */

/** `/a/b/` → ['a', 'b']. */
const parts = (/** @type {unknown} */ subpath) =>
	String(subpath ?? '')
		.split('/')
		.filter((p) => p !== '');

/**
 * `/scheduled/<author>/<category>` (a scheduled thread's folder): its author and category; null
 * for anything else (the jobs account's own staging folder included).
 * @param {unknown} subpath @param {string} space
 */
export function scheduledPlace(subpath, space) {
	const p = parts(subpath);
	if (p.length !== 3 || p[0] !== 'scheduled') return null;
	if (!isShortname(p[1]) || !isShortname(p[2]) || p[1] === jobsAccount(space)) return null;
	return { author: p[1], category: p[2] };
}

/**
 * Whether a scheduled thread's body says it is due at `now`: a publish time not after it, and
 * not marked failed.
 * @param {any} body @param {number} now
 */
export function isDue(body, now) {
	const at = body?.publish_at;
	return Number.isInteger(at) && at <= now && body?.publish_failed !== true;
}

/**
 * The body a scheduled thread is published with: without its schedule, and with what the thread
 * schema requires that dmart left out of its answer (1.7.14 and later drop a stored `{}`, `[]`,
 * `''` and `null`: a thread without custom fields reads back without `fields`).
 * @param {any} body
 */
export function publishedBody(body) {
	/** @type {Record<string, unknown>} */
	const out = {};
	for (const [k, v] of Object.entries(body ?? {})) if (!SCHEDULE_KEYS.includes(k)) out[k] = v;
	if (typeof out.title !== 'string') out.title = '';
	if (typeof out.body !== 'string') out.body = '';
	if (!out.fields || typeof out.fields !== 'object' || Array.isArray(out.fields)) out.fields = {};
	return out;
}

/** model/tiers.ts forumRoleOf @param {readonly string[]} roles @param {string} space */
export function forumRoleOf(roles, space) {
	const has = (/** @type {string} */ r) => roles.includes(`${space}_${r}`);
	if (has('admin')) return 'admin';
	if (has('moderator')) return 'moderator';
	if (has('member') || has('suspended')) return 'member';
	return 'anonymous';
}

const POWERS = ['read', 'reply', 'start', 'moderate'];
const CUSTOM_ROLE_KEY = /^r[a-z0-9]{8}$/;

/**
 * The forum's custom roles as stored (settings `custom_roles`), each with the powers dmart grants
 * (`applied`; customRoles.ts parseCustomRoles: a key in `applied_none` was applied with none).
 * @param {any} settings
 * @returns {{ key: string, retired: boolean, applied: Record<string, string> | null }[]}
 */
export function customRolesOf(settings) {
	const none = new Set(
		Array.isArray(settings?.applied_none)
			? settings.applied_none.filter((/** @type {unknown} */ k) => typeof k === 'string')
			: []
	);
	const raw = Array.isArray(settings?.custom_roles) ? settings.custom_roles : [];
	/** @type {{ key: string, retired: boolean, applied: Record<string, string> | null }[]} */
	const out = [];
	for (const r of raw) {
		if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !CUSTOM_ROLE_KEY.test(r.key))
			continue;
		/** @type {Record<string, string> | null} */
		let applied = null;
		if (r.applied && typeof r.applied === 'object' && !Array.isArray(r.applied)) {
			applied = {};
			for (const [cat, p] of Object.entries(r.applied))
				if (typeof p === 'string' && POWERS.includes(p)) applied[cat] = p;
		} else if (none.has(r.key)) applied = {};
		out.push({ key: r.key, retired: r.retired === true, applied });
	}
	return out;
}

/**
 * The highest power the account's held custom roles give it in `category` (access.ts level):
 * a role `<space>_cr_<key>` it holds whose definition is not retired and was applied.
 * @param {{ roles: readonly string[], space: string, category: string, customRoles: any }} i
 */
export function powerIn(i) {
	const prefix = `${i.space}_cr_`;
	const held = new Set(
		i.roles.filter((r) => r.startsWith(prefix)).map((r) => r.slice(prefix.length))
	);
	let best = -1;
	for (const r of i.customRoles) {
		if (!held.has(r.key) || r.retired || !r.applied) continue;
		best = Math.max(best, POWERS.indexOf(r.applied[i.category] ?? ''));
	}
	return best >= 0 ? POWERS[best] : null;
}

const atLeast = (/** @type {string | null} */ p, /** @type {string} */ min) =>
	p !== null && POWERS.indexOf(p) >= POWERS.indexOf(min);

/**
 * Whether an account with these roles may start a thread in the category (access.ts canStart):
 * not suspended, and its forum role may start in the tier (tiers.ts) or a custom role gives it
 * Start there.
 * @param {{ roles: readonly string[], space: string, tier: string, category: string,
 *   customRoles: any }} i
 */
export function mayStart(i) {
	if (i.roles.includes(`${i.space}_suspended`)) return false;
	const role = forumRoleOf(i.roles, i.space);
	const who = /** @type {any} */ (TIER_START)[i.tier];
	const staff = role === 'admin' || role === 'moderator';
	const base =
		who === 'roles' ? role === 'admin' : staff || (role === 'member' && who === 'members');
	return base || atLeast(powerIn(i), 'start');
}

/** Who starts threads in each tier (tiers.ts TIERS[t].start). */
const TIER_START = Object.freeze({
	pub: 'members',
	pubreply: 'staff',
	pubstaff: 'staff',
	mem: 'members',
	memreply: 'staff',
	memstaff: 'staff',
	staff: 'staff',
	priv: 'roles'
});

/**
 * Whether the author's new thread in the category waits for review (queue.ts waitsForReview):
 * the queue is on, the author is a plain member, not trusted, and no custom role of theirs gives
 * them Start there.
 * @param {{ settings: any, roles: readonly string[], space: string, category: string,
 *   customRoles: any }} i
 */
export function waitsForReview(i) {
	if (featuresOf(i.settings).review_new !== true) return false;
	if (forumRoleOf(i.roles, i.space) !== 'member') return false;
	if (i.roles.includes(`${i.space}_trusted`)) return false;
	return !atLeast(powerIn(i), 'start');
}

/**
 * Where a due scheduled thread goes, or why it can't (pure). `account`: the author's dmart user
 * record (null: gone, or out of the forum admin's sight); `category`: its /categories entry's
 * body (null: gone); `automod`: what the forum's auto-moderation says of it (automodVerdict):
 * a blocked word refuses it, a held word or a newcomer's link sends it to the approval queue
 * with that reason (`held`); `slowLeft`: the seconds before the author may post in the category
 * again (its slow mode, slowModeLeft): a thread going straight there waits that long (`wait`), for
 * a later run, never refused for it.
 * @param {{ space: string, author: string, categoryKey: string, schema: string, account: any,
 *   category: any, settings: any, automod?: 'blocked' | 'words' | 'links' | null,
 *   slowLeft?: number }} i
 * @returns {{ dest: string, queued: boolean, held?: 'words' | 'links', wait?: number }
 *   | { refused: PublishRefusal }}
 */
export function planPublish(i) {
	if (!i.schema.startsWith('thread_')) return { refused: 'malformed' };
	if (!i.account) return { refused: 'author_gone' };
	if (i.account.is_active === false) return { refused: 'author_inactive' };
	const roles = Array.isArray(i.account.roles)
		? i.account.roles.filter((/** @type {unknown} */ r) => typeof r === 'string')
		: [];
	if (roles.includes(`${i.space}_suspended`)) return { refused: 'suspended' };
	const tier = i.category?.tier;
	if (!i.category || typeof tier !== 'string' || !TIERS.includes(tier))
		return { refused: 'category_gone' };
	const types = Array.isArray(i.category.post_types) ? i.category.post_types : [];
	if (types.length && !types.some((/** @type {unknown} */ t) => `thread_${t}` === i.schema))
		return { refused: 'post_type' };
	const customRoles = customRolesOf(i.settings);
	const who = { roles, space: i.space, tier, category: i.categoryKey, customRoles };
	if (!mayStart(who)) return { refused: 'not_allowed' };
	if (i.automod === 'blocked') return { refused: 'blocked' };
	if (i.automod === 'words' || i.automod === 'links')
		return { dest: `/pending/${i.author}/${i.categoryKey}`, queued: true, held: i.automod };
	if (waitsForReview({ ...who, settings: i.settings }))
		return { dest: `/pending/${i.author}/${i.categoryKey}`, queued: true };
	const dest = `/c/${tier}/${i.categoryKey}`;
	if (typeof i.slowLeft === 'number' && i.slowLeft > 0)
		return { dest, queued: false, wait: i.slowLeft };
	return { dest, queued: false };
}

const LADDER = ['member', 'moderator', 'admin'];

/**
 * The account's roles once the suspension is lifted (suspensions.ts restoredRoles): the
 * suspended role off, and back on the stored roles that are forum roles (the ladder, the
 * trusted role, a custom role the forum defines: `known`); the member role in any case.
 * @param {readonly string[]} current @param {readonly string[]} stored @param {string} space
 * @param {readonly string[]} known
 */
export function restoredRoles(current, stored, space, known) {
	const ok = (/** @type {string} */ r) => {
		if (LADDER.some((l) => r === `${space}_${l}`) || r === `${space}_trusted`) return true;
		const prefix = `${space}_cr_`;
		if (!r.startsWith(prefix)) return false;
		const key = r.slice(prefix.length);
		return CUSTOM_ROLE_KEY.test(key) && known.includes(key);
	};
	return [
		...new Set([
			...current.filter((r) => r !== `${space}_suspended`),
			`${space}_member`,
			...stored.filter(ok)
		])
	];
}

/**
 * Whether the account holds a role or group the forum admin can't grant (accounts.ts
 * holdsForeign): such an account is not the forum's to change.
 * @param {{ roles: readonly string[], groups: readonly string[] }} a @param {string} space
 * @param {readonly string[]} known
 */
export function holdsForeign(a, space, known) {
	const ok = [
		...['branding', 'public', 'member', 'moderator', 'admin', 'suspended', 'trusted'].map(
			(r) => `${space}_${r}`
		),
		'logged_in'
	];
	const own = (/** @type {string} */ r) =>
		r.startsWith(`${space}_cr_`) && known.includes(r.slice(`${space}_cr_`.length));
	return a.groups.length > 0 || a.roles.some((r) => !ok.includes(r) && !own(r));
}

/** markdown.ts MENTION_CH and extractMentions (outside code). */
const MENTION_CH = '(?:[A-Za-z0-9_\\u0621-\\u064A\\u0660-\\u0669]|[\\u064B-\\u065F])';
const MENTION = new RegExp(`(?<!${MENTION_CH}|@)@(${MENTION_CH}{1,64})`, 'g');

/** The names a post @mentions, outside code. @param {unknown} md */
export function mentionsIn(md) {
	const text = (typeof md === 'string' ? md : '')
		.replace(/(```|~~~)[\s\S]*?(\1|$)/g, ' ')
		.replace(/`[^`\n]*`/g, ' ');
	const out = new Set();
	for (const m of text.matchAll(MENTION)) out.add(m[1]);
	return /** @type {string[]} */ ([...out]);
}

/**
 * When the timer should run next, from `now`: at the next tick, or just after the earliest
 * thing due before it (a post's publish time, a suspension's end).
 * @param {number} now @param {readonly (number | null | undefined)[]} due
 */
export function nextRunIn(now, due) {
	let best = TICK_MS;
	for (const t of due) {
		if (typeof t !== 'number' || !Number.isFinite(t)) continue;
		best = Math.min(best, Math.max(0, t - now) + DUE_SLACK_MS);
	}
	return best;
}

/** The moderation log entry an expired suspension's lift writes (modlog.ts logBody). */
export function unsuspendLog(/** @type {string} */ user) {
	return {
		action: 'unsuspend',
		member: user,
		target: null,
		title: '',
		category: null,
		reason: '',
		detail: { expired: true },
		private: false
	};
}

/* ------------------------------------------------------------------ REST */

/**
 * A small REST client for dmart as the jobs account: signs in with the stored password, keeps
 * the token, signs in again when dmart answers 401. `credentials()` reads credentials.json.
 * @param {{ dmartUrl: string, space: string, fetch?: typeof fetch,
 *   credentials: () => { shortname: string, password: string } | null }} o
 */
export function createRest(o) {
	const doFetch = o.fetch ?? fetch;
	const base = o.dmartUrl.replace(/\/+$/, '');
	/** @type {string | null} */
	let token = null;

	async function signIn() {
		const c = o.credentials();
		if (!c?.shortname || !c?.password)
			throw new Error('no credentials.json: run plugins/install.sh');
		const res = await doFetch(`${base}/user/login`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ shortname: c.shortname, password: c.password }),
			signal: AbortSignal.timeout(REST_TIMEOUT_MS)
		});
		const j = await res.json().catch(() => null);
		const t = j?.records?.[0]?.attributes?.access_token;
		if (typeof t !== 'string' || !t)
			throw new Error(
				`signing in as ${c.shortname} failed: ${JSON.stringify(j?.error ?? res.status)}`
			);
		token = t;
		return t;
	}

	/**
	 * One call with the token, signing in first and once again on a 401.
	 * @param {string} path @param {RequestInit} init
	 */
	async function call(path, init = {}) {
		for (let attempt = 0; ; attempt++) {
			const t = token ?? (await signIn());
			const res = await doFetch(base + path, {
				...init,
				headers: { ...(init.headers ?? {}), authorization: `Bearer ${t}` },
				signal: AbortSignal.timeout(REST_TIMEOUT_MS)
			});
			if (res.status === 401 && attempt === 0) {
				token = null;
				continue;
			}
			return res;
		}
	}

	/** @param {string} path @param {unknown} body */
	async function postJson(path, body) {
		const res = await call(path, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		const j = await res.json().catch(() => null);
		return j && typeof j === 'object' ? { http: res.status, ...j } : { http: res.status };
	}

	const slashless = (/** @type {string} */ s) => s.replace(/^\/+|\/+$/g, '');

	return {
		signIn,
		get signedIn() {
			return token !== null;
		},
		/** POST /managed/query (search) in `space` (the forum's by default). */
		query: (/** @type {Record<string, unknown>} */ q, space = o.space) =>
			postJson('/managed/query', { type: 'search', search: '', space_name: space, ...q }),
		/** One record of /managed/request. */
		request: (
			/** @type {string} */ type,
			/** @type {Record<string, unknown>} */ record,
			space = o.space
		) => postJson('/managed/request', { space_name: space, request_type: type, records: [record] }),
		/**
		 * An entry with its JSON payload and attachments; null when it is missing (or unreadable).
		 * `strict`: null only when dmart says it is missing (404); any other failure throws.
		 * @param {string} rt @param {string} subpath @param {string} shortname
		 */
		async entry(rt, subpath, shortname, space = o.space, strict = false) {
			const sp = slashless(subpath);
			const res = await call(
				`/managed/entry/${rt}/${space}/${sp ? `${sp}/` : ''}${shortname}?retrieve_json_payload=true&retrieve_attachments=true`
			);
			if (strict && !res.ok && res.status !== 404)
				throw new Error(`reading ${subpath}/${shortname} failed: HTTP ${res.status}`);
			if (!res.ok) return null;
			const j = await res.json().catch(() => null);
			return j && typeof j === 'object' && j.shortname ? j : null;
		},
		/** A media attachment's bytes and type (`file`: "<shortname>.<ext>"). */
		async download(/** @type {string} */ subpath, /** @type {string} */ file) {
			const res = await call(`/managed/payload/media/${o.space}/${slashless(subpath)}/${file}`);
			if (!res.ok) throw new Error(`downloading ${subpath}/${file} failed: HTTP ${res.status}`);
			return {
				bytes: new Uint8Array(await res.arrayBuffer()),
				type: res.headers.get('content-type') ?? 'application/octet-stream'
			};
		},
		/** Uploads a media attachment `shortname` under `subpath` (the post's own path). */
		async upload(
			/** @type {string} */ subpath,
			/** @type {string} */ shortname,
			/** @type {{ bytes: Uint8Array, type: string }} */ file,
			/** @type {string} */ ext
		) {
			const fd = new FormData();
			fd.append('space_name', o.space);
			fd.append(
				'request_record',
				new Blob(
					[
						JSON.stringify({
							resource_type: 'media',
							subpath,
							shortname,
							attributes: { is_active: true }
						})
					],
					{ type: 'application/json' }
				)
			);
			fd.append('payload_file', new Blob([file.bytes], { type: file.type }), `image.${ext}`);
			const res = await call('/managed/resource_with_payload', { method: 'POST', body: fd });
			const j = await res.json().catch(() => null);
			return j && typeof j === 'object' ? { http: res.status, ...j } : { http: res.status };
		}
	};
}

/** @typedef {ReturnType<typeof createRest>} Rest */

/** The record-level failure inside dmart's 430 envelope, else the top-level error. @param {any} j */
function failure(j) {
	const f = j?.error?.info?.[0]?.failed?.[0];
	if (f) return String(f.error ?? '');
	return String(j?.error?.message ?? '');
}

/** Whether a refused create says the record is there already (an earlier run wrote it). */
const exists = (/** @type {any} */ j) => /entry exists|already exist/i.test(failure(j));

/**
 * A published thread's mention notice in an inbox: one per scheduled thread (the scheduled
 * record's uuid, the same in every run that publishes it).
 */
export function mentionShortname(/** @type {unknown} */ scheduledUuid) {
	return typeof scheduledUuid === 'string' && scheduledUuid
		? `sm_${threadKey(scheduledUuid)}`
		: 'auto';
}

/* ------------------------------------------------------------------ the jobs */

/**
 * The jobs of one forum: `run()` does one pass (publish what is due, lift what ended) and says
 * when the next should be; `start()` keeps it going on a timer; `wake()` asks for a pass soon.
 * @param {{ space: string, rest: Rest, now?: () => number, log?: (msg: string) => void,
 *   writeState?: (state: Record<string, unknown>) => void }} o
 */
export function createJobs(o) {
	const { space, rest } = o;
	const now = o.now ?? Date.now;
	const log = o.log ?? ((/** @type {string} */ msg) => process.stderr.write(`${msg}\n`));
	const jobs = jobsAccount(space);
	/** @type {Map<string, number>} scheduled post → failed attempts */
	const attempts = new Map();
	/** When the soonest thread this run left for slow mode may go (null: none left). */
	let slowDue = /** @type {number | null} */ (null);
	const autoClose = createAutoClose({ rest, now, log });

	/** The forum's stored settings body, or null. */
	async function settings() {
		const e = await rest.entry('content', '/settings', 'forum');
		return e?.payload?.body ?? null;
	}

	/** The author's dmart account as the jobs account sees it (the forum admin's row filter). */
	async function account(/** @type {string} */ user) {
		const j = await rest.query(
			{ subpath: '/users', filter_types: ['user'], filter_shortnames: [user], limit: 1 },
			'management'
		);
		if (j.status !== 'success') throw new Error(`reading ${user}'s account failed: ${failure(j)}`);
		const rec = (j.records ?? []).find((/** @type {any} */ r) => r.shortname === user);
		if (!rec) return null;
		const a = rec.attributes ?? {};
		return {
			is_active: a.is_active !== false,
			roles: Array.isArray(a.roles) ? a.roles : [],
			groups: Array.isArray(a.groups) ? a.groups : []
		};
	}

	/**
	 * Marks a scheduled thread as one that can't be published (its author sees why, and the due
	 * query no longer finds it). Resolves whether it could.
	 */
	async function markFailed(
		/** @type {string} */ subpath,
		/** @type {string} */ shortname,
		/** @type {PublishRefusal} */ why
	) {
		const r = await rest.request('patch', {
			resource_type: 'content',
			subpath,
			shortname,
			attributes: {
				payload: { content_type: 'json', body: { publish_failed: true, publish_error: why } }
			}
		});
		if (r.status !== 'success') {
			log(`marking ${subpath}/${shortname} failed: ${failure(r)}`);
			return false;
		}
		log(`${subpath}/${shortname} can't be published: ${why}`);
		return true;
	}

	/** Whether `user` has a profile (a mention of anyone else is no one). */
	async function hasProfile(/** @type {string} */ user) {
		return (await rest.entry('content', `/profiles/${user}`, 'profile')) !== null;
	}

	/**
	 * Tells the people a published thread @mentions (notifications.ts notifyPublished): a
	 * `published_mention` notice, never the author or the jobs account; best effort. Each notice
	 * is called `name` (mentionShortname), so telling again (a run that stopped before the
	 * scheduled one went) finds it written.
	 */
	async function tellMentions(
		/** @type {any} */ body,
		/** @type {string} */ author,
		/** @type {{ subpath: string, shortname: string, tier: string }} */ at,
		/** @type {any} */ forum,
		/** @type {string} */ name
	) {
		if (featuresOf(forum).notifications === false) return;
		const text = QUIET_TIERS.includes(at.tier) ? '' : excerpt(body?.body);
		for (const u of mentionsIn(body?.body).slice(0, 20)) {
			if (u === author || u === jobs || !isShortname(u)) continue;
			try {
				if (!(await hasProfile(u))) continue;
				const r = await rest.request('create', {
					resource_type: 'content',
					subpath: `/notifications/${u}`,
					shortname: name,
					attributes: {
						is_active: true,
						payload: {
							content_type: 'json',
							schema_shortname: 'notification',
							body: {
								kind: 'moderation',
								actor: jobs,
								action: 'published_mention',
								target: { subpath: at.subpath, shortname: at.shortname },
								excerpt: text,
								read: false
							}
						}
					}
				});
				if (r.status !== 'success' && !exists(r))
					log(`telling ${u} of a mention failed: ${failure(r)}`);
			} catch (e) {
				log(`telling ${u} of a mention failed: ${String(e)}`);
			}
		}
	}

	/** Deletes a record, saying so when it can't (one already gone counts as deleted). */
	async function drop(/** @type {string} */ subpath, /** @type {string} */ shortname) {
		const r = await rest.request('delete', {
			resource_type: 'content',
			subpath,
			shortname,
			attributes: {}
		});
		if (r.status !== 'success' && !/not (found|available)|missing/i.test(failure(r)))
			log(`removing ${subpath}/${shortname} failed: ${failure(r)}`);
	}

	/**
	 * Removes what the staging folder holds: a copy is made and moved within one publish, so one
	 * left there is a publish a process stopped in the middle of (the next one stages afresh).
	 */
	async function clearStaging() {
		const j = await rest.query({
			subpath: `/scheduled/${jobs}`,
			filter_types: ['content'],
			retrieve_json_payload: false,
			limit: 100
		});
		for (const r of j.records ?? []) {
			const p = parts(r.subpath);
			if (p.length === 3 && p[1] === jobs && isShortname(r.shortname))
				await drop(`/${p.join('/')}`, r.shortname);
		}
	}

	/**
	 * Marks a record that can't be published: 'refused', or 'waiting' when the mark is refused
	 * (it stays due: the run reads on past it, and the next one tries again).
	 * @param {string} subpath @param {string} shortname @param {PublishRefusal} why
	 * @returns {Promise<'refused' | 'waiting'>}
	 */
	async function refuse(subpath, shortname, why) {
		return (await markFailed(subpath, shortname, why)) ? 'refused' : 'waiting';
	}

	/**
	 * Publishes one due scheduled thread (a query record names it; it is read again whole). The
	 * copy is staged afresh from what the author has now, so it is dated now and holds their last
	 * edit; a failed attempt leaves no copy behind. A thread an earlier run already moved into
	 * place (and stopped before the rest, or whose move's answer was lost) is finished: the people
	 * it mentions told, its scheduled original gone. A record that is no scheduled thread is marked
	 * as one that can't be published. 'gone': no longer due (deleted, or rescheduled meanwhile);
	 * 'waiting': still due, left as it is.
	 * @returns {Promise<'published' | 'queued' | 'refused' | 'waiting' | 'gone'>}
	 */
	async function publish(/** @type {any} */ rec, /** @type {any} */ forum) {
		const subpath = `/${parts(rec.subpath).join('/')}`;
		const shortname = String(rec.shortname ?? '');
		// dmart lists no record it can't name; the jobs' own folder is cleared at each run's start
		if (!isShortname(shortname) || parts(subpath)[1] === jobs) return 'waiting';
		const at = scheduledPlace(subpath, space);
		// a record a member wrote by hand above /scheduled/<me>/<category>, or deeper
		if (!at) return refuse(subpath, shortname, 'malformed');
		// the thread as it is now, with its pictures: deleted, rescheduled or failed meanwhile, it
		// waits (a read that fails is a failed attempt)
		const source = await rest.entry('content', subpath, shortname, space, true);
		if (!source) return 'gone';
		const payload = source.payload ?? {};
		const body = payload.body;
		if (!isDue(body, now())) {
			if (body?.publish_failed === true) return 'waiting';
			if (Number.isInteger(body?.publish_at) && body.publish_at > now()) return 'gone';
			// a time dmart's search finds due that is no whole number (a record without a schema)
			return refuse(subpath, shortname, 'malformed');
		}
		const schema = String(payload.schema_shortname ?? '');
		if (
			source.owner_shortname !== at.author ||
			payload.content_type !== 'json' ||
			!body ||
			typeof body !== 'object'
		)
			return refuse(subpath, shortname, 'malformed');
		const cat = await rest.entry('content', '/categories', at.category);
		const author = await account(at.author);
		const plan = planPublish({
			space,
			author: at.author,
			categoryKey: at.category,
			schema,
			account: author,
			category: cat?.payload?.body ?? null,
			settings: forum,
			automod: await automodVerdict(at, author, cat?.payload?.body, body, forum),
			slowLeft: await slowModeLeft(at, author, cat?.payload?.body, forum)
		});
		if ('refused' in plan) return refuse(subpath, shortname, plan.refused);
		const done = plan.queued ? 'queued' : 'published';
		// the people it @mentions, once it is in its category (from the queue, its approver tells
		// them); always before the original goes: while the original is there, the next run
		// finishes this publish, telling them again under the same names
		const tell = () =>
			plan.queued
				? Promise.resolve()
				: tellMentions(
						body,
						at.author,
						{ subpath: plan.dest, shortname, tier: parts(plan.dest)[1] },
						forum,
						mentionShortname(source.uuid)
					);

		// an earlier run moved it there and stopped before the rest (or the move's answer was
		// lost): the mentions may be untold, and the original is left
		const there = await rest.entry('content', plan.dest, shortname);
		if (there) {
			if (there.owner_shortname !== at.author) return refuse(subpath, shortname, 'failed');
			await tell();
			await drop(subpath, shortname);
			log(`finished publishing ${subpath}/${shortname} to ${plan.dest}`);
			return done;
		}
		// too soon after the author's last post there (slow mode): a later run publishes it
		if (plan.wait) {
			const when = now() + plan.wait * 1000;
			slowDue = slowDue === null ? when : Math.min(slowDue, when);
			return 'waiting';
		}

		const stage = `/scheduled/${jobs}/${at.author}`;
		await drop(stage, shortname); // an old copy: never published as it is
		const r = await rest.request('create', {
			resource_type: 'content',
			subpath: stage,
			shortname,
			attributes: {
				is_active: true,
				payload: {
					content_type: 'json',
					schema_shortname: schema,
					// why the queue holds it, for the staff reviewing it (auto-moderation)
					body: { ...publishedBody(body), ...('held' in plan ? { held: plan.held } : {}) }
				}
			}
		});
		if (r.status !== 'success')
			throw new Error(`staging ${subpath}/${shortname} failed: ${failure(r)}`);
		try {
			// its pictures, under the same names, so the links in its text find them where it goes
			for (const m of source.attachments?.media ?? []) {
				const file = m?.attributes?.payload?.body;
				if (!isShortname(m?.shortname)) continue;
				if (typeof file !== 'string' || !/^[^/?#]+\.[A-Za-z0-9]+$/.test(file)) continue;
				const ext = file.slice(file.lastIndexOf('.') + 1);
				const bytes = await rest.download(`${subpath}/${shortname}`, file);
				const up = await rest.upload(`${stage}/${shortname}`, m.shortname, bytes, ext);
				if (up.status !== 'success')
					throw new Error(`copying the picture ${file} failed: ${failure(up)}`);
			}
			const given = await rest.request('assign', {
				resource_type: 'content',
				subpath: stage,
				shortname,
				attributes: { owner_shortname: at.author }
			});
			if (given.status !== 'success')
				throw new Error(`giving the copy to ${at.author} failed: ${failure(given)}`);
			const moved = await rest.request('move', {
				resource_type: 'content',
				subpath: stage,
				shortname,
				attributes: {
					src_subpath: stage,
					src_shortname: shortname,
					dest_subpath: plan.dest,
					dest_shortname: shortname
				}
			});
			if (moved.status !== 'success')
				throw new Error(`publishing ${subpath}/${shortname} failed: ${failure(moved)}`);
		} catch (e) {
			// no copy stays behind (a move that landed with its answer lost: the next run finishes it)
			await drop(stage, shortname).catch(() => {});
			throw e;
		}
		await tell();
		await drop(subpath, shortname);
		log(`published ${subpath}/${shortname} to ${plan.dest}`);
		return done;
	}

	/**
	 * What the forum's auto-moderation says of a due thread (automod.mjs judgeNew): null before
	 * "Update forum" brought it, without rules, for staff, and when it can't tell (a failed read).
	 * @param {{ author: string, category: string }} at @param {any} author its account
	 * @param {any} cat its category's body @param {any} body @param {any} forum
	 * @returns {Promise<'blocked' | 'words' | 'links' | null>}
	 */
	async function automodVerdict(at, author, cat, body, forum) {
		try {
			if (!author || !cat || typeof cat.tier !== 'string') return null;
			if (!(await rest.entry('content', '/settings', AUTOMOD_READY))) return null;
			const stored = await rest.entry('content', RULES_SUBPATH, RULES_SHORTNAME);
			const rules = compileRules(stored?.payload?.body);
			if (!rules) return null;
			const roles = Array.isArray(author.roles) ? author.roles : [];
			const customRoles = customRolesOf(forum);
			if (mayModerate({ roles, space, tier: cat.tier, category: at.category, customRoles }))
				return null;
			return await judgeNew({
				rules,
				body,
				queue: (await rest.entry('content', '/settings', QUEUE_READY)) !== null,
				priorPosts: async () => {
					const j = await rest.query({
						subpath: '/c',
						filter_types: ['content'],
						search: `@owner_shortname:${at.author} -@payload.body.deleted:true`,
						retrieve_total: true,
						limit: 1
					});
					const total = j?.attributes?.total;
					return j?.status === 'success' && Number.isInteger(total) ? total : null;
				}
			});
		} catch (e) {
			log(
				`auto-moderation could not judge ${at.author}'s thread, published as it is: ${String(e)}`
			);
			return null;
		}
	}

	/**
	 * The seconds before the author may post in the category again under its slow mode (guard.mjs
	 * slowMode, for a new thread: the category's interval, the author's newest post anywhere in
	 * it): 0 when it has none, before "Update forum" brought it, for staff, and when it can't tell.
	 * @param {{ author: string, category: string }} at @param {any} author its account
	 * @param {any} cat its category's body @param {any} forum
	 */
	async function slowModeLeft(at, author, cat, forum) {
		try {
			const interval = slowSeconds(cat?.slow_mode_seconds);
			if (!interval || !author || typeof cat.tier !== 'string') return 0;
			if (!(await rest.entry('content', '/settings', SLOW_MODE_READY))) return 0;
			const roles = Array.isArray(author.roles) ? author.roles : [];
			const customRoles = customRolesOf(forum);
			if (mayModerate({ roles, space, tier: cat.tier, category: at.category, customRoles }))
				return 0;
			const t = now();
			const j = await rest.query({
				subpath: `/c/${cat.tier}/${at.category}`,
				filter_types: ['content'],
				search: `@owner_shortname:${at.author} @created_at:[${t - interval * 1000} 32503679999000]`,
				sort_by: 'created_at',
				sort_type: 'descending',
				retrieve_json_payload: false,
				limit: 1
			});
			const last = j?.status === 'success' && Array.isArray(j.records) ? j.records[0] : null;
			if (!last) return 0;
			return secondsLeft({ interval, lastAt: last.attributes?.created_at, now: t });
		} catch (e) {
			log(`slow mode could not judge ${at.author}'s thread, published as it is: ${String(e)}`);
			return 0;
		}
	}

	/** A page of the due scheduled threads, oldest time first: DUE_PAGE from `offset`. */
	async function duePosts(/** @type {number} */ t, offset = 0) {
		const j = await rest.query({
			subpath: '/scheduled',
			filter_types: ['content'],
			search: `@payload.body.publish_at:[0 ${t}] -@payload.body.publish_failed:true`,
			sort_by: 'payload.body.publish_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			limit: DUE_PAGE,
			offset
		});
		if (j.status !== 'success') throw new Error(`reading the due posts failed: ${failure(j)}`);
		return /** @type {any[]} */ (j.records ?? []);
	}

	/** The next publish time after `t`, or null. */
	async function nextPost(/** @type {number} */ t) {
		const j = await rest.query({
			subpath: '/scheduled',
			filter_types: ['content'],
			search: `@payload.body.publish_at:[${t + 1} 32503679999000] -@payload.body.publish_failed:true`,
			sort_by: 'payload.body.publish_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			limit: 10
		});
		// the first whole time (a record without a schema may hold another kind)
		for (const r of j.records ?? []) {
			const at = r?.attributes?.payload?.body?.publish_at;
			if (Number.isInteger(at)) return at;
		}
		return null;
	}

	/**
	 * Lifts `user`'s suspension when its end has passed (suspensions.ts liftSuspension with
	 * `expired`): read again first, roles back, record gone, logged, the member told.
	 * @returns {Promise<boolean>} whether it lifted
	 */
	async function lift(
		/** @type {string} */ user,
		/** @type {any} */ forum,
		/** @type {boolean} */ logReady
	) {
		const known = customRolesOf(forum).map((r) => r.key);
		const acc = await account(user);
		if (!acc) {
			log(`${user}'s suspension ended, but the account is out of reach`);
			return false;
		}
		if (holdsForeign(acc, space, known)) {
			log(`${user}'s suspension ended, but the account holds roles from outside the forum`);
			return false;
		}
		const rec = await rest.entry('content', `/standing/${user}`, 'suspension');
		const b = rec?.payload?.body;
		if (!rec || typeof b?.until !== 'number' || b.until > now()) return false;
		if (acc.roles.includes(`${space}_suspended`)) {
			const stored = Array.isArray(b.roles)
				? b.roles.filter((/** @type {unknown} */ r) => typeof r === 'string')
				: [];
			const r = await rest.request(
				'update',
				{
					resource_type: 'user',
					subpath: '/users',
					shortname: user,
					attributes: { roles: restoredRoles(acc.roles, stored, space, known) }
				},
				'management'
			);
			if (r.status !== 'success')
				throw new Error(`giving ${user} its roles back failed: ${failure(r)}`);
		}
		const del = await rest.request('delete', {
			resource_type: 'content',
			subpath: `/standing/${user}`,
			shortname: 'suspension',
			attributes: {}
		});
		if (del.status !== 'success')
			throw new Error(`removing ${user}'s suspension record failed: ${failure(del)}`);
		if (logReady) {
			const l = await rest.request('create', {
				resource_type: 'content',
				subpath: '/modlog',
				shortname: 'auto',
				attributes: {
					is_active: true,
					payload: { content_type: 'json', schema_shortname: 'mod_log', body: unsuspendLog(user) }
				}
			});
			if (l.status !== 'success') log(`logging ${user}'s lift failed: ${failure(l)}`);
		}
		if (featuresOf(forum).notifications !== false) {
			const n = await rest.request('create', {
				resource_type: 'content',
				subpath: `/notifications/${user}`,
				shortname: 'auto',
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						schema_shortname: 'notification',
						body: {
							kind: 'moderation',
							actor: jobs,
							action: 'unsuspended',
							target: { subpath: `/profiles/${user}`, shortname: 'profile' },
							excerpt: '',
							read: false
						}
					}
				}
			});
			if (n.status !== 'success') log(`telling ${user} of the lift failed: ${failure(n)}`);
		}
		log(`lifted ${user}'s suspension (it ended)`);
		return true;
	}

	/**
	 * The suspensions whose end has passed are lifted; returns how many, and the next end. It
	 * reads on past the ones it can't lift (an account from outside the forum or out of reach, a
	 * lift that fails): a lifted one's record goes, so each next page starts after those that
	 * stay, up to SUSPENSIONS_SCAN records.
	 */
	async function liftEnded(/** @type {any} */ forum, /** @type {boolean} */ logReady) {
		let lifted = 0;
		/** @type {number | null} */
		let next = null;
		const seen = new Set();
		for (let offset = 0, read = 0; read < SUSPENSIONS_SCAN;) {
			const j = await rest.query({
				subpath: '/standing',
				filter_types: ['content'],
				filter_schema_names: ['suspension'],
				filter_shortnames: ['suspension'],
				sort_by: 'payload.body.until',
				sort_type: 'ascending',
				retrieve_json_payload: true,
				limit: SUSPENSIONS_PAGE,
				offset
			});
			if (j.status !== 'success') throw new Error(`reading the suspensions failed: ${failure(j)}`);
			const page = /** @type {any[]} */ (j.records ?? []);
			read += page.length;
			let stay = 0;
			for (const r of page) {
				stay++;
				// pages overlap where ends are equal (dmart adds no tiebreaker)
				if (seen.has(r.subpath)) continue;
				seen.add(r.subpath);
				const p = parts(r.subpath);
				const until = r.attributes?.payload?.body?.until;
				if (
					p.length !== 2 ||
					p[0] !== 'standing' ||
					!isShortname(p[1]) ||
					typeof until !== 'number'
				)
					continue;
				if (until > now()) {
					next = next === null ? until : Math.min(next, until);
					continue;
				}
				try {
					if (await lift(p[1], forum, logReady)) {
						lifted++;
						stay--;
					}
				} catch (e) {
					log(`lifting ${p[1]}'s suspension failed: ${String(e)}`);
				}
			}
			if (page.length < SUSPENSIONS_PAGE) break;
			offset += stay;
		}
		return { lifted, next };
	}

	/** Where the next run starts reading the due list (past what the last one could not move). */
	let dueFrom = 0;

	/**
	 * Publishes the due scheduled threads, oldest first: at most DUE_PAGE, reading at most
	 * DUE_SCAN. What it publishes, queues or marks leaves the due list; what stays (a record it
	 * can't mark, a publish that failed and is tried again next run) is read past: each next page
	 * starts after those. Stopped at DUE_SCAN, the next run reads on from there, and the one after
	 * the end from the start. Resolves whether it stopped short of the end. `counts` is filled in.
	 * @param {any} forum @param {Record<string, number>} counts
	 */
	async function publishDue(forum, counts) {
		const seen = new Set();
		const full = () => counts.published + counts.queued >= DUE_PAGE;
		let offset = dueFrom;
		for (let read = 0; ;) {
			const page = await duePosts(now(), offset);
			read += page.length;
			let stay = 0;
			for (const rec of page) {
				const key = `${rec.subpath}/${rec.shortname}`;
				// pages overlap where times are equal (dmart adds no tiebreaker): it is still there
				if (seen.has(key) || full()) {
					stay++;
					continue;
				}
				seen.add(key);
				try {
					const r = await publish(rec, forum);
					if (r === 'waiting') stay++;
					else if (r !== 'gone') counts[r]++;
					attempts.delete(key);
				} catch (e) {
					const n = (attempts.get(key) ?? 0) + 1;
					attempts.set(key, n);
					log(`publishing ${key} failed (${n}/${MAX_ATTEMPTS}): ${String(e)}`);
					if (n < MAX_ATTEMPTS) {
						stay++;
						continue;
					}
					attempts.delete(key);
					const place = `/${parts(rec.subpath).join('/')}`;
					if (await markFailed(place, String(rec.shortname), 'failed').catch(() => false))
						counts.refused++;
					else stay++;
				}
			}
			offset += stay;
			if (page.length < DUE_PAGE) {
				dueFrom = 0;
				return false;
			}
			if (full() || read >= DUE_SCAN) {
				// published its fill: the next run starts from the start; read its fill: from here
				dueFrom = full() ? 0 : offset;
				return true;
			}
		}
	}

	/**
	 * One pass. Returns what it did (also written to state.json) and when the next should run.
	 * @returns {Promise<{ state: Record<string, unknown>, nextIn: number }>}
	 */
	async function run() {
		const started = now();
		/** @type {Record<string, unknown>} */
		const state = {
			at: new Date(started).toISOString(),
			ok: false,
			signed_in: false,
			ready: false,
			published: 0,
			queued: 0,
			refused: 0,
			lifted: 0,
			closed: 0
		};
		/** @type {(number | null)[]} */
		const due = [];
		try {
			const forum = await settings();
			state.signed_in = rest.signedIn;
			const ready = (await rest.entry('content', '/settings', SCHEDULED_READY)) !== null;
			state.ready = ready;
			if (ready && forum) {
				const counts = /** @type {Record<string, number>} */ ({
					published: 0,
					queued: 0,
					refused: 0
				});
				// one process, one run at a time: a copy still staged is from a run that stopped
				await clearStaging();
				slowDue = null;
				const more = await publishDue(forum, counts);
				Object.assign(state, counts);
				// a thread slow mode held back: the next run when it may go
				due.push(slowDue);
				// stopped short of the end having got somewhere: the rest are due now too
				if (more && counts.published + counts.queued + counts.refused > 0) due.push(now());
				due.push(await nextPost(now()));
				const modlog = (await rest.entry('content', '/settings', 'modlog_ready')) !== null;
				const sus = await liftEnded(forum, modlog);
				state.lifted = sus.lifted;
				due.push(sus.next);
			}
			state.ok = true;
		} catch (e) {
			state.error = String(e instanceof Error ? e.message : e).slice(0, 300);
			log(`montada_jobs: ${String(state.error)}`);
			// dmart still starting, or a passing failure: try again soon rather than in a minute
			due.push(now() + RETRY_MS);
		}
		// auto-close, once signed in: its failures are its own (logged), never the run's
		if (rest.signedIn) {
			try {
				const ac = await autoClose.run();
				state.closed = ac.closed;
				// stopped at its lock limit: the rest are due now too
				if (ac.more) due.push(now());
			} catch (e) {
				log(`montada_jobs auto-close: ${String(e instanceof Error ? e.message : e)}`);
			}
		}
		state.signed_in = rest.signedIn;
		o.writeState?.(state);
		return { state, nextIn: nextRunIn(now(), due) };
	}

	let running = false;
	let again = false;
	/** @type {ReturnType<typeof setTimeout> | null} */
	let early = null;
	let earlyAt = Infinity;
	/** @type {ReturnType<typeof setInterval> | null} */
	let ticker = null;

	/** Asks for a pass in `ms` (the earliest request wins). */
	function soon(/** @type {number} */ ms) {
		const at = now() + ms;
		if (early && earlyAt <= at) return;
		if (early) clearTimeout(early);
		earlyAt = at;
		early = setTimeout(() => {
			early = null;
			earlyAt = Infinity;
			void tick();
		}, ms);
	}

	/** One pass, never two at once (a request meanwhile makes one more after it). */
	async function tick() {
		if (running) {
			again = true;
			return;
		}
		running = true;
		let nextIn = TICK_MS;
		try {
			nextIn = (await run()).nextIn;
		} catch (e) {
			log(`montada_jobs: ${String(e)}`);
		} finally {
			running = false;
		}
		if (again) {
			again = false;
			soon(WAKE_MS);
		} else if (nextIn < TICK_MS) soon(nextIn);
	}

	return {
		run,
		tick,
		/** A write that may concern the jobs: a pass soon. */
		wake: () => soon(WAKE_MS),
		/** A category changed (its auto-close, say): a pass soon, auto-close included. */
		wakeAutoClose() {
			autoClose.poke();
			soon(WAKE_MS);
		},
		/** The timer: a first pass shortly, then every TICK_MS (and earlier when something is due). */
		start() {
			if (ticker) return;
			ticker = setInterval(() => void tick(), TICK_MS);
			soon(FIRST_RUN_MS);
		},
		stop() {
			if (ticker) clearInterval(ticker);
			if (early) clearTimeout(early);
			ticker = null;
			early = null;
		}
	};
}

/* ------------------------------------------------------------------ the plugin */

/** @param {string} dir */
function readCredentials(dir) {
	try {
		const c = JSON.parse(readFileSync(join(dir, 'credentials.json'), 'utf8'));
		return typeof c?.shortname === 'string' && typeof c?.password === 'string' ? c : null;
	} catch {
		return null;
	}
}

/** Writes state.json whole (a reader never sees half of it). @param {string} dir */
function stateWriter(dir) {
	return (/** @type {Record<string, unknown>} */ state) => {
		try {
			const tmp = join(dir, `${STATE_FILE}.tmp`);
			writeFileSync(tmp, JSON.stringify(state) + '\n', { mode: 0o644 });
			renameSync(tmp, join(dir, STATE_FILE));
		} catch {
			// the status just shows no recent run
		}
	};
}

/** @type {ReturnType<typeof createJobs> | null} the running process's jobs */
let current = null;

/**
 * Whether a write is one the jobs act on soon: a member's scheduled thread (made, changed,
 * deleted: a "Publish now" sets its time to now) or a suspension record. Everything else the
 * hook hears only keeps the process alive.
 * @param {any} e @param {string} space
 */
export function concernsJobs(e, space) {
	if (!e || e.space_name !== space) return false;
	if (e.user_shortname === jobsAccount(space)) return false;
	const p = parts(e.subpath);
	if (p[0] === 'standing') return true;
	return p[0] === 'scheduled' && p[1] !== jobsAccount(space);
}

/**
 * Whether a write changed a category (an admin's, never the jobs' own): auto-close starts a cycle
 * at once rather than when the last one's wait is over.
 * @param {any} e @param {string} space
 */
export function concernsAutoClose(e, space) {
	if (!e || e.space_name !== space) return false;
	if (e.user_shortname === jobsAccount(space)) return false;
	return parts(e.subpath)[0] === 'categories';
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: { type: 'hook', version: VERSION },
	async hook(e, ctx) {
		try {
			if (current && concernsAutoClose(e, ctx.space)) current.wakeAutoClose();
			else if (current && concernsJobs(e, ctx.space)) current.wake();
		} catch {
			// never a failed delivery
		}
		return OK;
	},
	failed: () => OK,
	/** Called once when the process starts (montada.mjs): the timer begins. */
	start(ctx) {
		const dir = ctx.dir;
		current = createJobs({
			space: ctx.space,
			rest: createRest({
				dmartUrl: ctx.conf.dmart_url,
				space: ctx.space,
				credentials: () => readCredentials(dir)
			}),
			log: ctx.log,
			writeState: stateWriter(dir)
		});
		current.start();
	}
};
