// montada_guard: a before-hook on content creates (and moves in from outside `/c`, as the approval
// queue publishes) of threads and replies under `/c` of the forum space.
// - Locks: it refuses a reply under a locked or deleted thread unless its writer may moderate
//   that category: the forum's admins, its moderators (outside the private tier) and members
//   holding an applied custom role at Moderate there, as the app decides (model/access.ts
//   canModerate, forum/posting.ts canReplyTo). dmart answers the client HTTP 400 "plugin rejected
//   create: thread is locked". Only while `features.follow_alerts` is on (locks are not
//   notifications: the forum's notifications switch doesn't matter here).
// - Slow mode (round 3): in a category with `slow_mode_seconds`, or under a thread with its own
//   (which wins), a member who is not staff posts once per that interval: the category's new
//   threads and replies count, or the thread's replies for a thread's own setting. One query (the
//   writer's newest post in that scope within the interval, an epoch-ms bound: dmart stamps posts
//   with the host's clock) as the writer. A refusal says `montada:slow:<seconds left>`. Only new
//   posts (a move is an approver's), and only once "Update forum" wrote /settings/slow_mode_ready.
//
// A before-hook that throws, answers an error or hangs vetoes the write, so this one fails
// open: anything it can't establish (an unreadable settings entry, category, thread or account,
// a callback that fails, a bug) answers ok.
import { categoryPath, featuresOf, isThreadSchema, newPost } from './forum.mjs';

export const VERSION = '1.1.0';
const OK = Object.freeze({ status: 'ok' });

/** customRoles.ts CUSTOM_ROLE_KEY */
const CUSTOM_ROLE_KEY = /^r[a-z0-9]{8}$/;

/**
 * Whether an account with these dmart roles may moderate the category `category` of tier
 * `tier` (model/access.ts canModerate): a forum admin anywhere, a moderator outside `priv`, or a
 * held custom role (`<space>_cr_<key>`) whose stored definition is not retired and was applied
 * with Moderate on that category.
 * @param {{ roles: unknown, space: string, tier: string, category: string, customRoles: unknown }} i
 */
export function mayModerate(i) {
	const roles = Array.isArray(i.roles) ? i.roles.filter((r) => typeof r === 'string') : [];
	if (roles.includes(`${i.space}_admin`)) return true;
	if (roles.includes(`${i.space}_moderator`) && i.tier !== 'priv') return true;
	const prefix = `${i.space}_cr_`;
	const held = new Set(
		roles
			.filter((r) => r.startsWith(prefix))
			.map((r) => r.slice(prefix.length))
			.filter((k) => CUSTOM_ROLE_KEY.test(k))
	);
	if (!held.size || !Array.isArray(i.customRoles)) return false;
	return i.customRoles.some(
		(r) =>
			r &&
			typeof r === 'object' &&
			held.has(r.key) &&
			r.retired !== true &&
			r.applied &&
			typeof r.applied === 'object' &&
			r.applied[i.category] === 'moderate'
	);
}

/** Why a thread takes no reply from a member: 'locked', 'deleted' or null (it does). */
export function closedReason(/** @type {any} */ threadBody) {
	if (threadBody?.locked === true) return 'locked';
	if (threadBody?.deleted === true) return 'deleted';
	return null;
}

/** The marker "Update forum" writes once categories and threads take `slow_mode_seconds`. */
export const SLOW_MODE_READY = 'slow_mode_ready';
/** The intervals a category or a thread may have (model/slowMode.ts SLOW_MODE_OPTIONS). */
export const SLOW_MODE_SECONDS = Object.freeze([10, 30, 60, 300, 900, 3600]);
/** The upper bound that means "no upper end" (dates.ts FAR_FUTURE_MS). */
const FAR_FUTURE_MS = 32_503_679_999_000;
/** How long a category's entry is trusted when montada.json says nothing (as the settings). */
const CATEGORY_TTL_MS = 5_000;

/** A stored `slow_mode_seconds` as an interval in seconds; 0 for none (or one not offered). */
export function slowSeconds(/** @type {unknown} */ v) {
	return typeof v === 'number' && SLOW_MODE_SECONDS.includes(v) ? v : 0;
}

/**
 * Seconds until the writer may post again (pure): from its newest post's time (dmart's
 * host-local stamp, read in this process's zone: dmart starts its plugins with its own TZ), at
 * least 1 and at most the interval (a stamp that can't be read, or a clock that differs, counts
 * as the whole interval).
 * @param {{ interval: number, lastAt: unknown, now: number }} i
 */
export function secondsLeft(i) {
	const at =
		typeof i.lastAt === 'string' ? Date.parse(i.lastAt.replace(/(\.\d{3})\d+/, '$1')) : NaN;
	const left = Number.isFinite(at)
		? Math.ceil((at + i.interval * 1000 - i.now) / 1000)
		: i.interval;
	return Math.min(i.interval, Math.max(1, left));
}

/** The refusal's message: the client reads `montada:slow:<seconds>`. */
export const slowRefusal = (/** @type {number} */ s) => `montada:slow:${s}`;

/** @type {WeakMap<object, Map<string, { at: number, entry: any }>>} */
const categoryCache = new WeakMap();

/** A category's entry (/categories/<key>), cached as the settings are; null when missing. */
async function categoryOf(
	/** @type {import('./context.mjs').Ctx} */ ctx,
	/** @type {string} */ key
) {
	const ttl =
		typeof ctx.conf?.settings_ttl_ms === 'number' ? ctx.conf.settings_ttl_ms : CATEGORY_TTL_MS;
	let byKey = categoryCache.get(ctx);
	if (!byKey) categoryCache.set(ctx, (byKey = new Map()));
	const hit = byKey.get(key);
	if (hit && ctx.now() - hit.at < ttl) return hit.entry;
	const entry = await ctx.loadEntry('/categories', key);
	byKey.set(key, { at: ctx.now(), entry });
	return entry;
}

/**
 * Whether the writer may moderate the post's category (load_user, the settings' custom roles);
 * null when that can't be read.
 * @param {{ tier: string, category: string, actor: string }} p
 * @param {import('./context.mjs').Ctx} ctx @param {any} settings
 */
async function moderates(p, ctx, settings) {
	const user = await ctx.callback('load_user', { shortname: p.actor });
	if (!user || typeof user !== 'object' || !Array.isArray(user.roles)) return null;
	return mayModerate({
		roles: user.roles,
		space: ctx.space,
		tier: p.tier,
		category: p.category,
		customRoles: settings?.custom_roles
	});
}

/**
 * The slow-mode refusal of a new post, or null: the interval and scope (the thread's own, else
 * its category's), then the writer's newest post there within it.
 * @param {{ tier: string, category: string, thread: string | null, actor: string }} p
 * @param {import('./context.mjs').Ctx} ctx
 * @param {any} thread the reply's thread entry when already read (undefined: not yet)
 * @param {() => Promise<boolean | null>} isStaff
 */
async function slowMode(p, ctx, thread, isStaff) {
	if (!(await ctx.marker(SLOW_MODE_READY))) return null;
	const folder = categoryPath(p.tier, p.category);
	let interval = 0;
	let scope = { subpath: folder, exact: false };
	if (p.thread !== null) {
		const t = thread === undefined ? await ctx.loadEntry(folder, p.thread) : thread;
		interval = slowSeconds(t?.payload?.body?.slow_mode_seconds);
		if (interval) scope = { subpath: `${folder}/${p.thread}`, exact: true };
	}
	if (!interval)
		interval = slowSeconds((await categoryOf(ctx, p.category))?.payload?.body?.slow_mode_seconds);
	if (!interval) return null;
	if ((await isStaff()) !== false) return null; // staff, or can't tell
	const now = ctx.now();
	const r = await ctx.callback('query', {
		type: 'search',
		space_name: ctx.space,
		subpath: scope.subpath,
		exact_subpath: scope.exact,
		filter_types: ['content'],
		search: `@owner_shortname:${p.actor} @created_at:[${now - interval * 1000} ${FAR_FUTURE_MS}]`,
		sort_by: 'created_at',
		sort_type: 'descending',
		retrieve_json_payload: false,
		limit: 1
	});
	const last = Array.isArray(r?.records) ? r.records[0] : undefined;
	if (r?.status !== 'success' || !last) return null;
	return slowRefusal(secondsLeft({ interval, lastAt: last.attributes?.created_at, now }));
}

/**
 * @param {any} e @param {import('./context.mjs').Ctx} ctx
 * @returns {Promise<{ status: string, message?: string }>}
 */
async function hook(e, ctx) {
	try {
		const p = newPost(e, ctx.space);
		if (!p) return OK;
		const reply = p.thread !== null && p.schema === 'reply';
		if (!reply && !(p.thread === null && isThreadSchema(p.schema))) return OK;
		const settings = await ctx.settings();
		/** @type {boolean | null | undefined} */
		let staff;
		const isStaff = async () => {
			if (staff === undefined) staff = await moderates(p, ctx, settings);
			return staff;
		};
		/** @type {any} the reply's thread, once read */
		let thread;
		if (reply && featuresOf(settings).follow_alerts === true) {
			thread = await ctx.loadEntry(categoryPath(p.tier, p.category), p.thread);
			const why = closedReason(thread?.payload?.body);
			if (why && (await isStaff()) === false)
				return { status: 'error', message: `thread is ${why}` };
		}
		// slow mode judges new posts only: a move in is an approver's (or the jobs account's)
		if (p.moved) return OK;
		const slow = await slowMode(p, ctx, thread, isStaff);
		return slow ? { status: 'error', message: slow } : OK;
	} catch (err) {
		ctx.log(`could not judge a post, let through: ${String(err)}`);
		return OK;
	}
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: { type: 'hook', version: VERSION },
	hook,
	// never a veto by accident: a thrown error lets the write through
	failed: () => OK
};
