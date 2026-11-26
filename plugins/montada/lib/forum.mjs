// What the plugins know of a Montada forum's layout (src/lib/model/paths.ts, tiers.ts,
// names.ts): pure, so the unit tests cover it.

/** Every access tier (TIER_KEYS); the ones a visitor may read come first. */
export const TIERS = Object.freeze([
	'pub',
	'pubreply',
	'pubstaff',
	'mem',
	'memreply',
	'memstaff',
	'staff',
	'priv'
]);
/** Tiers everyone may read (TIERS[t].read === 'public'): no "can this member read it" check. */
export const PUBLIC_TIERS = Object.freeze(['pub', 'pubreply', 'pubstaff']);
/** Tiers whose posts never travel as text to an inbox (notifications.ts excerptAllowed). */
export const QUIET_TIERS = Object.freeze(['staff', 'priv']);

/** The notifier bot of a forum space (names.ts notifierAccount). */
export const notifierAccount = (/** @type {string} */ space) => `${space}_notifier`;

/** A thread's key in /reads, /follows and /saved: its uuid, lowercase, no dashes (threadKey). */
export function threadKey(/** @type {string} */ uuid) {
	return String(uuid).replace(/-/g, '').toLowerCase();
}

const SHORTNAME = /^(?:[A-Za-z0-9_ء-ي٠-٩]|[ً-ٟ]){1,64}$/;
/** dmart's shortname rule (paths.ts isShortname). */
export const isShortname = (/** @type {unknown} */ s) => typeof s === 'string' && SHORTNAME.test(s);

/** `/a/b/` → ['a', 'b']. */
const parts = (/** @type {unknown} */ subpath) =>
	String(subpath ?? '')
		.split('/')
		.filter((p) => p !== '');

/**
 * Where a post is: `/c/<tier>/<category>` (a thread) or `/c/<tier>/<category>/<thread>` (a
 * reply). Null for anything else.
 * @param {unknown} subpath
 * @returns {{ tier: string, category: string, thread: string | null } | null}
 */
export function postPlace(subpath) {
	const p = parts(subpath);
	if (p[0] !== 'c' || p.length < 3 || p.length > 4 || !TIERS.includes(p[1])) return null;
	return { tier: p[1], category: p[2], thread: p[3] ?? null };
}

/** Whether `subpath` is under the forum's `/c` (where posts live). */
export const underC = (/** @type {unknown} */ subpath) => parts(subpath)[0] === 'c';

/**
 * The post a content event of the forum space is about, when it is a post that just appeared in
 * a category: created there, or moved in from outside `/c` (the approval queue's `/pending`, a
 * scheduled post's folder). A move inside `/c` (a thread moved to another category takes its
 * replies along) is not a new post. Null for anything else.
 * @param {any} e the hook event
 * @param {string} space
 * @returns {{ tier: string, category: string, thread: string | null, shortname: string,
 *   schema: string, actor: string, moved: boolean } | null}
 */
export function newPost(e, space) {
	if (!e || e.space_name !== space || e.resource_type !== 'content') return null;
	const moved = e.action_type === 'move';
	if (e.action_type !== 'create' && !moved) return null;
	if (moved && underC(e.attributes?.src_subpath)) return null;
	const at = postPlace(e.subpath);
	if (!at || !isShortname(e.shortname)) return null;
	if (at.thread !== null && !isShortname(at.thread)) return null;
	return {
		...at,
		shortname: e.shortname,
		schema: String(e.schema_shortname ?? ''),
		actor: String(e.user_shortname ?? ''),
		moved
	};
}

/** `/c/<tier>/<category>`: a category's folder. */
export const categoryPath = (/** @type {string} */ tier, /** @type {string} */ category) =>
	`/c/${tier}/${category}`;

/** The forum's feature switches as stored (`/settings/forum` body.features), {} when unreadable. */
export function featuresOf(/** @type {any} */ settings) {
	const f = settings?.features;
	return f && typeof f === 'object' && !Array.isArray(f) ? f : {};
}

/**
 * Whether follow alerts are on: an admin's "Update forum" found montada_follow running and stored
 * `features.follow_alerts`, and the forum's notifications are not switched off. Until then the
 * plugins do nothing (the client still sends the owner's reply notice).
 */
export function followAlertsOn(/** @type {any} */ settings) {
	const f = featuresOf(settings);
	return f.follow_alerts === true && f.notifications !== false;
}

/** The marker "Update forum" writes once follows take categories and tags (paths.ts). */
export const FOLLOW_TOPICS_READY = 'follow_topics_ready';

/** The marker "Update forum" writes once follows take saved searches (paths.ts, round 3). */
export const SEARCH_ALERTS_READY = 'search_alerts_ready';

/** A category key (admin/keys.ts CATEGORY_KEY). */
export const isCategoryKey = (/** @type {unknown} */ s) =>
	typeof s === 'string' && /^[a-z0-9_]{1,64}$/.test(s);

const TAG_CHAR = /^[\p{L}\p{M}\p{N}_-]$/u;
/**
 * The tag rule (model/tags.ts isSafeTag): letters, marks, digits, `_` and `-`, at most 32, not
 * starting or ending with `_`/`-`, never a word dmart reads as a value. Only such a tag goes into
 * a search string; a thread may still carry an old one (`c++`), which nobody can follow.
 */
export function isSafeTag(/** @type {unknown} */ t) {
	if (typeof t !== 'string' || !t) return false;
	const chars = [...t];
	if (chars.length > 32 || !chars.every((c) => TAG_CHAR.test(c))) return false;
	if (/^[-_]|[-_]$/.test(t)) return false;
	return !['null', 'true', 'false'].includes(t.toLowerCase());
}

/** A thread's record: its schema is a post type's (`thread_<type>`). */
export const isThreadSchema = (/** @type {unknown} */ s) =>
	typeof s === 'string' && s.startsWith('thread_');
