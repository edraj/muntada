// montada_follow: an after-hook on content creates and moves under `/c` of the forum space.
// For a new reply (created, or moved in from the approval queue or a schedule) it
// - follows the thread for the replier (a `following` record in /follows/<replier>, unless they
//   have a record for it already: a mute stays a mute);
// - writes a `follow_reply` notification to every follower: the members with a `following`
//   record for the thread and its owner (unless the owner muted it), except the replier, anyone
//   who ignores the replier or muted the category (their /prefs mute list), and, in a tier
//   visitors can't read, anyone dmart says can no longer read the thread (a query run as them);
// - stamps /settings/follow_status now and then (the admin dashboard shows the last delivery).
// For a new thread (created, or moved in) it writes a `follow_thread` notification to every
// member following its category or one of its tags (round 2, topics.mjs), and a `follow_search`
// one to every member a saved search of theirs matches (round 3, searches.mjs), except its author
// and, as for replies, anyone who ignores the author or muted the category, or can no longer read
// it. Both go out in one fan-out under one shortname per thread, so a member gets one alert for
// it (a follow wins over a search). Each kind waits for its own "Update forum" marker
// (follow_topics_ready, search_alerts_ready): before it, the notification schema lacks the kind.
// It does nothing while the forum's `features.follow_alerts` is off (the client then still sends
// the owner's reply notice itself), and writes as the forum's notifier bot over REST.
//
// Delivery is at least once: a redelivered event writes the same notification shortnames, which
// dmart refuses as existing, and that counts as done. At most BATCH recipients are checked per
// delivery (two callbacks each, under dmart's 256 per exchange); a reply with more followers
// answers an error so dmart delivers it again, and the next delivery continues after the last one
// checked (by name: the list is rebuilt each time, and someone who unfollowed meanwhile shifts
// it). A delivery that can't do its work (the bot gets no token) answers an error too: dmart's
// outbox delivers it again later (12 attempts over about five hours), where an ok would lose it,
// since the client leaves the owner's reply notice to this plugin.
import { randomUUID } from 'node:crypto';
import { alreadyExists, failureOf } from './context.mjs';
import { excerpt } from './excerpt.mjs';
import {
	FOLLOW_TOPICS_READY,
	PUBLIC_TIERS,
	SEARCH_ALERTS_READY,
	QUIET_TIERS,
	categoryPath,
	followAlertsOn,
	isShortname,
	isThreadSchema,
	newPost,
	notifierAccount,
	threadKey
} from './forum.mjs';
import {
	followableTags,
	planTopicRecipients,
	threadAlertShortname,
	titleExcerpt,
	topicRows,
	topicSearch
} from './topics.mjs';
import {
	SAVED_SEARCHES,
	SEARCHES_MAX,
	SEARCH_SLOTS,
	mergeThreadRecipients,
	planSearchRecipients,
	searchRows
} from './searches.mjs';

export const VERSION = '1.0.0';
/** Recipients checked (mute list, read access) and alerted in one delivery. */
export const BATCH = 100;
/** Follow records read per query. */
const FOLLOWS_PAGE = 500;
/** Notifications written at once. */
const WRITERS = 8;
/**
 * A delivery checks no new recipient after this long, and starts no new write after this long
 * once the writes began: dmart kills a plugin silent for 30 s, and gives a delivery 60 s.
 */
export const TIME_BUDGET_MS = 20_000;
/** /settings/follow_status is stamped again once its stored time is this old. */
export const STAMP_EVERY_MS = 10 * 60_000;
/** Deliveries remembered half done (a process serves one dmart; this bounds its memory). */
const PROGRESS_MAX = 1000;

const OK = Object.freeze({ status: 'ok' });

/** A follow alert's shortname in the recipient's inbox: one per reply. */
export function alertShortname(/** @type {string} */ replyUuid) {
	return `fr_${threadKey(replyUuid)}`;
}

/**
 * The follow records of one thread as query records give them: `/follows/<member>/<key>`.
 * @param {any[]} records
 * @returns {{ member: string, state: string }[]}
 */
export function followRows(records) {
	const out = [];
	for (const r of records ?? []) {
		const p = String(r?.subpath ?? '')
			.split('/')
			.filter(Boolean);
		if (p.length !== 2 || p[0] !== 'follows') continue;
		const body = r?.attributes?.payload?.body;
		// a category or tag follow is never a thread's (topics.mjs)
		if (body?.kind !== undefined && body?.kind !== null && body?.kind !== 'thread') continue;
		const state = body?.state;
		if (state === 'following' || state === 'muted') out.push({ member: p[1], state });
	}
	return out;
}

/**
 * Who is told of a reply, before the mute and read checks: every `following` record's member
 * and the thread's owner without a record of their own (follows.ts followsThread: an owner
 * follows until they mute), never the replier; sorted, so a later delivery continues in the
 * same order. `autoFollow`: the replier has no record for the thread yet.
 * @param {{ records: { member: string, state: string }[], owner: unknown, replier: string }} i
 */
export function planRecipients(i) {
	/** @type {Map<string, string>} */
	const state = new Map();
	for (const r of i.records) if (isShortname(r.member)) state.set(r.member, r.state);
	const out = new Set();
	for (const [m, s] of state) if (s === 'following') out.add(m);
	if (typeof i.owner === 'string' && isShortname(i.owner) && !state.has(i.owner)) out.add(i.owner);
	out.delete(i.replier);
	return {
		recipients: [...out].sort(),
		autoFollow: isShortname(i.replier) && !state.has(i.replier)
	};
}

/**
 * Whether a member's mute list (/prefs/<member>/mutes body) hides alerts about this reply: they
 * ignore its author or muted its category (mutes.ts hidesAlert).
 * @param {any} body @param {string} replier @param {string} category
 */
export function mutedBy(body, replier, category) {
	const has = (/** @type {unknown} */ v, /** @type {string} */ x) =>
		Array.isArray(v) && v.includes(x);
	return has(body?.members, replier) || has(body?.categories, category);
}

/**
 * @type {Map<string, string>} event → the last recipient checked by a delivery left half done
 * (the next delivery starts after it in the sorted list)
 */
const progress = new Map();

/** The order recipient lists are sorted in (planRecipients, planTopicRecipients). */
const after = (/** @type {string} */ a, /** @type {string} */ b) => a > b;

/** The bot's token, or why there is none (the delivery fails, and dmart delivers it again). */
const NO_TOKEN = Object.freeze({
	status: 'error',
	message: 'the notifier bot got no token (Update forum makes it): dmart delivers this again'
});

/** @param {import('./context.mjs').Ctx} ctx @param {string} key @param {string} tok */
async function followRecords(ctx, key, tok) {
	/** @type {any[]} */
	const all = [];
	for (let offset = 0; ; offset += FOLLOWS_PAGE) {
		const j = await ctx.query(
			{
				subpath: '/follows',
				filter_types: ['content'],
				filter_schema_names: ['follow_record'],
				filter_shortnames: [key],
				retrieve_json_payload: true,
				// one name in every member's folder: page by a unique column (dmart adds no tiebreaker)
				sort_by: 'uuid',
				sort_type: 'ascending',
				limit: FOLLOWS_PAGE,
				offset
			},
			tok
		);
		if (j.status !== 'success')
			throw new Error(`reading the thread's followers failed: ${JSON.stringify(failureOf(j))}`);
		const page = Array.isArray(j.records) ? j.records : [];
		all.push(...page);
		if (page.length < FOLLOWS_PAGE) return followRows(all);
	}
}

/**
 * Whether `member` may read the thread now: dmart runs the query as them (impersonation), at
 * the category's own folder (a query at /c is empty for members). An account that is gone,
 * deleted or deactivated reads nothing.
 * @param {import('./context.mjs').Ctx} ctx
 */
async function canRead(
	ctx,
	/** @type {string} */ member,
	/** @type {string} */ folder,
	/** @type {string} */ thread
) {
	const r = await ctx.callback('query', {
		type: 'search',
		space_name: ctx.space,
		subpath: folder,
		exact_subpath: true,
		filter_shortnames: [thread],
		search: '',
		limit: 1,
		retrieve_json_payload: false,
		as_actor: member
	});
	const total = r?.attributes?.total;
	return r?.status === 'success' && typeof total === 'number' && total >= 1;
}

/**
 * Runs `jobs` with at most `n` at a time.
 * @template T @param {(() => Promise<T>)[]} jobs @param {number} n @returns {Promise<T[]>}
 */
export async function pool(jobs, n) {
	/** @type {T[]} */
	const out = new Array(jobs.length);
	let next = 0;
	const worker = async () => {
		while (next < jobs.length) {
			const i = next++;
			out[i] = await jobs[i]();
		}
	};
	await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
	return out;
}

/** A time as dmart writes its own dates: local, without a zone. */
export function dmartDate(/** @type {number} */ ms) {
	const d = new Date(ms);
	const p = (/** @type {number} */ n, w = 2) => String(n).padStart(w, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(
		d.getMinutes()
	)}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/**
 * Stamps /settings/follow_status (the dashboard's "last sent") once the stored time is
 * STAMP_EVERY_MS old. The notifier has no grant on /settings, so this is dmart's trusted
 * `save_entry` (no schema or permission check; the history names the replier, marked x-plugin).
 * @param {import('./context.mjs').Ctx} ctx
 */
async function stamp(ctx) {
	try {
		const now = ctx.now();
		const cur = await ctx.loadEntry('/settings', 'follow_status');
		const last = Date.parse(cur?.payload?.body?.last_sent_at ?? '');
		if (Number.isFinite(last) && now - last < STAMP_EVERY_MS && last <= now) return;
		const payload = {
			content_type: 'json',
			schema_shortname: 'follow_status',
			body: { last_sent_at: new Date(now).toISOString() }
		};
		const entry = cur
			? { ...cur, updated_at: dmartDate(now), payload: { ...(cur.payload ?? {}), ...payload } }
			: {
					uuid: randomUUID(),
					space_name: ctx.space,
					subpath: '/settings',
					shortname: 'follow_status',
					resource_type: 'content',
					is_active: true,
					owner_shortname: ctx.conf.bot || notifierAccount(ctx.space),
					tags: [],
					created_at: dmartDate(now),
					updated_at: dmartDate(now),
					payload
				};
		const r = await ctx.callback('save_entry', { entry });
		if (r?.code !== 0) ctx.log(`stamping follow_status failed: ${JSON.stringify(r)}`);
	} catch (e) {
		ctx.log(`stamping follow_status failed: ${String(e)}`);
	}
}

/**
 * @param {any} e @param {import('./context.mjs').Ctx} ctx
 * @returns {Promise<{ status: string, message?: string }>}
 */
async function hook(e, ctx) {
	const p = newPost(e, ctx.space);
	if (!p) return OK;
	if (p.thread === null) return newThread(e, p, ctx);
	if (p.schema !== 'reply') return OK;
	if (!followAlertsOn(await ctx.settings())) return OK;
	const folder = categoryPath(p.tier, p.category);
	const threadPath = `${folder}/${p.thread}`;
	const reply = await ctx.loadEntry(threadPath, p.shortname);
	const thread = await ctx.loadEntry(folder, p.thread);
	// gone since (deleted, or moved on): nothing to tell
	if (!reply || !thread || reply.payload?.body?.deleted === true) return OK;
	const replier = reply.owner_shortname;
	if (!isShortname(replier) || typeof reply.uuid !== 'string' || typeof thread.uuid !== 'string')
		return OK;
	const tok = await ctx.token();
	if (!tok) return NO_TOKEN; // logged by ctx.token()

	const key = threadKey(thread.uuid);
	const plan = planRecipients({
		records: await followRecords(ctx, key, tok),
		owner: thread.owner_shortname,
		replier
	});
	if (plan.autoFollow) {
		const r = await ctx.request(
			'create',
			{
				resource_type: 'content',
				subpath: `/follows/${replier}`,
				shortname: key,
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						schema_shortname: 'follow_record',
						body: {
							thread_subpath: threadPath,
							state: 'following',
							since: new Date(ctx.now()).toISOString()
						}
					}
				}
			},
			tok
		);
		if (r.status !== 'success' && !alreadyExists(r))
			ctx.log(`following ${threadPath} for ${replier} failed: ${JSON.stringify(failureOf(r))}`);
	}

	const quiet = QUIET_TIERS.includes(p.tier);
	const body = {
		kind: 'follow_reply',
		actor: replier,
		target: { subpath: threadPath, shortname: p.shortname },
		excerpt: quiet ? '' : excerpt(reply.payload?.body?.body),
		read: false
	};
	return fanOut(ctx, {
		eventKey: String(e.event_id ?? reply.uuid),
		recipients: plan.recipients,
		keep: (m) =>
			mayTell(ctx, m, {
				author: replier,
				tier: p.tier,
				category: p.category,
				thread: /** @type {string} */ (p.thread)
			}),
		shortname: alertShortname(reply.uuid),
		body: () => body,
		where: threadPath,
		tok
	});
}

/**
 * Whether `m` is told of a post by `author` in a thread: not if they ignore the author or muted
 * the category, nor, in a tier visitors can't read, if dmart says they can't read the thread.
 * Two callbacks at most.
 * @param {import('./context.mjs').Ctx} ctx @param {string} m
 * @param {{ author: string, tier: string, category: string, thread: string }} at
 */
async function mayTell(ctx, m, at) {
	const mutes = await ctx.loadEntry(`/prefs/${m}`, 'mutes');
	if (mutes && mutedBy(mutes.payload?.body, at.author, at.category)) return false;
	if (PUBLIC_TIERS.includes(at.tier)) return true;
	return canRead(ctx, m, categoryPath(at.tier, at.category), at.thread);
}

/**
 * Checks (`keep`) and alerts at most BATCH of `recipients` (sorted) after the last one the
 * previous delivery of this event checked, writing one notification each (same shortname: a
 * redelivery finds it written). Answers an error while some are left or a write failed, so dmart
 * delivers the event again.
 * @param {import('./context.mjs').Ctx} ctx
 * @param {{ eventKey: string, recipients: string[], keep: (m: string) => Promise<boolean>,
 *   shortname: string, body: (m: string) => Record<string, unknown>, where: string,
 *   tok: string }} o
 * @returns {Promise<{ status: string, message?: string }>}
 */
async function fanOut(ctx, o) {
	const done = progress.get(o.eventKey);
	// the list is read afresh each delivery: whoever unfollowed or followed meanwhile moves the
	// rest, so it goes on by name, not by place
	const all = done === undefined ? o.recipients : o.recipients.filter((m) => after(m, done));
	const began = ctx.now();
	/** @type {string[]} */
	const to = [];
	let next = 0;
	for (; next < all.length && next < BATCH; next++) {
		if (ctx.now() - began > TIME_BUDGET_MS) break;
		if (await o.keep(all[next])) to.push(all[next]);
	}

	// no write starts once dmart's line timeout comes near (a write left out is a failure: the
	// redelivery writes it)
	const writesUntil = ctx.now() + TIME_BUDGET_MS;
	const results = await pool(
		to.map((m) => async () => {
			if (ctx.now() > writesUntil) return 'failed';
			try {
				const r = await ctx.request(
					'create',
					{
						resource_type: 'content',
						subpath: `/notifications/${m}`,
						shortname: o.shortname,
						attributes: {
							is_active: true,
							payload: { content_type: 'json', schema_shortname: 'notification', body: o.body(m) }
						}
					},
					o.tok
				);
				if (r.status === 'success') return 'sent';
				if (alreadyExists(r)) return 'had';
				ctx.log(`alerting ${m} failed: ${JSON.stringify(failureOf(r))}`);
			} catch (err) {
				ctx.log(`alerting ${m} failed: ${String(err)}`);
			}
			return 'failed';
		}),
		WRITERS
	);
	if (results.includes('sent') || results.includes('had')) await stamp(ctx);

	if (results.includes('failed')) {
		// dmart delivers it again; this batch is checked again (what was written reads as done)
		return { status: 'error', message: `some follow alerts failed (${o.where})` };
	}
	if (next < all.length) {
		const last = next > 0 ? all[next - 1] : done;
		progress.delete(o.eventKey);
		if (last !== undefined) progress.set(o.eventKey, last);
		while (progress.size > PROGRESS_MAX)
			progress.delete(/** @type {string} */ (progress.keys().next().value));
		return {
			status: 'error',
			message: `continuing later: ${next} of ${all.length} followers done (${o.where})`
		};
	}
	progress.delete(o.eventKey);
	return OK;
}

/** Category and tag follow records read per query. */
const TOPIC_PAGE = 500;

/** @param {import('./context.mjs').Ctx} ctx @param {string} search @param {string} tok */
async function topicRecords(ctx, search, tok) {
	/** @type {any[]} */
	const all = [];
	for (let offset = 0; ; offset += TOPIC_PAGE) {
		const j = await ctx.query(
			{
				subpath: '/follows',
				filter_types: ['content'],
				filter_schema_names: ['follow_record'],
				search,
				retrieve_json_payload: true,
				// every member's follow of one target has the same name: page by a unique column
				sort_by: 'uuid',
				sort_type: 'ascending',
				limit: TOPIC_PAGE,
				offset
			},
			tok
		);
		if (j.status !== 'success')
			throw new Error(`reading the topic followers failed: ${JSON.stringify(failureOf(j))}`);
		const page = Array.isArray(j.records) ? j.records : [];
		all.push(...page);
		if (page.length < TOPIC_PAGE) return topicRows(all);
	}
}

/** How long the saved searches read are used at most (while no search was saved or removed). */
export const SEARCHES_TTL_MS = 60_000;

/**
 * @type {{ at: number, print: string, rows: import('./searches.mjs').SavedSearch[] } | null}
 * the saved searches last read, and what told them apart then (savedSearches)
 */
let searchCache = null;

/**
 * Every member's saved searches (searches.mjs searchRows), SEARCHES_MAX records at most, by
 * uuid: their slots only (SEARCH_SLOTS, the same names in every /follows/<member>), so records
 * under other names neither count nor crowd. Kept SEARCHES_TTL_MS, and read again sooner when a
 * cheap look (one record of the same slots: how many there are, and the newest) says one was
 * saved or removed since.
 * @param {import('./context.mjs').Ctx} ctx @param {string} tok
 */
async function savedSearches(ctx, tok) {
	const base = {
		subpath: '/follows',
		filter_types: ['content'],
		filter_schema_names: ['follow_record'],
		filter_shortnames: [...SEARCH_SLOTS],
		search: SAVED_SEARCHES
	};
	const look = await ctx.query(
		{ ...base, sort_by: 'created_at', sort_type: 'descending', limit: 1, offset: 0 },
		tok
	);
	if (look.status !== 'success')
		throw new Error(`reading the saved searches failed: ${JSON.stringify(failureOf(look))}`);
	const total = look.attributes?.total;
	if (total === 0) return [];
	const print = `${total}/${look.records?.[0]?.uuid ?? ''}`;
	const now = ctx.now();
	if (searchCache && searchCache.print === print && now - searchCache.at < SEARCHES_TTL_MS)
		return searchCache.rows;
	/** @type {any[]} */
	const all = [];
	for (let offset = 0; offset < SEARCHES_MAX; offset += TOPIC_PAGE) {
		const j = await ctx.query(
			{
				...base,
				retrieve_json_payload: true,
				sort_by: 'uuid',
				sort_type: 'ascending',
				limit: Math.min(TOPIC_PAGE, SEARCHES_MAX - offset),
				offset
			},
			tok
		);
		if (j.status !== 'success')
			throw new Error(`reading the saved searches failed: ${JSON.stringify(failureOf(j))}`);
		const page = Array.isArray(j.records) ? j.records : [];
		all.push(...page);
		if (page.length < TOPIC_PAGE) break;
	}
	if (all.length >= SEARCHES_MAX)
		ctx.log(`${SEARCHES_MAX} saved searches or more: the ones past them alert nobody`);
	const rows = searchRows(all);
	searchCache = { at: now, print, rows };
	return rows;
}

/**
 * A new thread (created in a category, or moved in from the approval queue or a schedule):
 * alerts the members following its category or one of its tags, and those a saved search of
 * theirs matches.
 * @param {any} e
 * @param {{ tier: string, category: string, shortname: string }} p
 * @param {import('./context.mjs').Ctx} ctx
 */
async function newThread(e, p, ctx) {
	if (!followAlertsOn(await ctx.settings())) return OK;
	// before "Update forum", notifications take neither follow_thread nor follow_search
	const topicsOn = await ctx.marker(FOLLOW_TOPICS_READY);
	const searchesOn = await ctx.marker(SEARCH_ALERTS_READY);
	if (!topicsOn && !searchesOn) return OK;
	const folder = categoryPath(p.tier, p.category);
	const thread = await ctx.loadEntry(folder, p.shortname);
	if (!thread || !isThreadSchema(thread.payload?.schema_shortname)) return OK;
	const b = thread.payload?.body ?? {};
	if (b.deleted === true) return OK;
	// its author, not whoever moved it in (a moderator approving it)
	const author = thread.owner_shortname;
	if (!isShortname(author) || typeof thread.uuid !== 'string') return OK;
	const tags = followableTags(b.tags);
	const search = topicsOn ? topicSearch(p.category, tags) : '';
	if (!search && !searchesOn) return OK;
	const tok = await ctx.token();
	if (!tok) return NO_TOKEN; // logged by ctx.token()

	const topics = search
		? planTopicRecipients({
				rows: await topicRecords(ctx, search, tok),
				category: p.category,
				tags,
				author
			})
		: [];
	const searches = searchesOn
		? planSearchRecipients({
				searches: await savedSearches(ctx, tok),
				category: p.category,
				tags: b.tags,
				title: b.title,
				body: b.body,
				author
			})
		: [];
	const plan = mergeThreadRecipients(topics, searches);
	if (!plan.length) return OK;
	const why = new Map(plan.map((r) => [r.member, r]));
	const quiet = QUIET_TIERS.includes(p.tier);
	const target = { subpath: folder, shortname: p.shortname };
	const text = quiet ? '' : titleExcerpt(b.title);
	return fanOut(ctx, {
		eventKey: `t:${String(e.event_id ?? thread.uuid)}`,
		recipients: plan.map((r) => r.member),
		keep: (m) =>
			mayTell(ctx, m, { author, tier: p.tier, category: p.category, thread: p.shortname }),
		// one name per thread, whatever led to it: one alert per thread and member
		shortname: threadAlertShortname(thread.uuid),
		body: (m) => {
			const r = why.get(m);
			if (r?.query !== undefined)
				return {
					kind: 'follow_search',
					actor: author,
					target,
					excerpt: text,
					query: r.query,
					read: false
				};
			return {
				kind: 'follow_thread',
				actor: author,
				target,
				excerpt: text,
				via: r?.via ?? 'category',
				read: false
			};
		},
		where: `${folder}/${p.shortname}`,
		tok
	});
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = { info: { type: 'hook', version: VERSION }, hook };

/** Test seam: forgets the deliveries in progress and the saved searches read. */
export function resetForTests() {
	progress.clear();
	searchCache = null;
}
