// montada_push: an after-hook on notification creates under `/notifications` of the forum space.
// For each new alert in a member's inbox it sends a phone notification (Web Push) to the
// devices the member turned them on for: `/prefs/<member>/push`, a member-private entry the
// notifications page writes (endpoint and keys of each browser subscription, 10 at most).
//
// - The message: "<actor> <phrase>" in the member's language (their profile's, else the forum's),
//   the alert's excerpt cut to 120 characters (none for a post in the staff or private tier, as
//   the inbox does, moderation notices aside), and where it leads (the post, else the inbox).
//   The bell's mutes apply: nothing about an ignored member or a muted category, moderation aside.
// - The member's notification settings apply (`/prefs/<member>/notify`, lib/notifyprefs.mjs,
//   once "Update forum" wrote /settings/notify_prefs_ready): nothing for a group they switched
//   off (moderation aside), and nothing during their quiet hours (the alert stays in the inbox;
//   nothing is sent later). Read with load_entry and kept PREFS_KEEP_MS (PREFS_MAX members).
// - Sent as RFC 8291 aes128gcm with a VAPID (RFC 8292) authorization, the forum's key pair from
//   vapid.json, to each device at once (at most SENDERS at a time, SEND_TIMEOUT_MS each). A
//   device its push service answers 404 or 410 for is gone: it leaves the member's entry (dmart's
//   trusted save_entry; no account of the forum may write in another member's /prefs).
// - An endpoint is written by the member, so it is only POSTed to on a push service's own host
//   (PUSH_HOSTS, https) or a host the install named (montada.json `push_hosts`, e.g. a test's).
// - Nothing happens while the forum's notifications are off, or before "Update forum" wrote its
//   marker (/settings/push_ready, with the schema of the devices entry).
// - At most once (config.json `at_most_once`): a phone that buzzed must not buzz again for a
//   redelivery, so a failure is logged and answered ok.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dmartDate, mutedBy, pool } from './follow.mjs';
import { QUIET_TIERS, featuresOf, isShortname, notifierAccount, postPlace } from './forum.mjs';
import { NOTIFY, NOTIFY_READY, inQuietHours, switchedOff } from './notifyprefs.mjs';
import { pushTitle } from './pushtext.mjs';
import { encrypt, vapidSigner } from './webpush.mjs';

export const VERSION = '1.1.0';
/** The member's devices entry in /prefs/<member>. */
export const PUSH = 'push';
/** The marker "Update forum" writes under /settings once the devices entry has its schema. */
export const PUSH_READY = 'push_ready';
/** Devices a member may have (the schema says so too). */
export const MAX_DEVICES = 10;
/** A notification's text, at most. */
export const EXCERPT_MAX = 120;
/** One push service request may take this long. */
export const SEND_TIMEOUT_MS = 5_000;
/** Requests to push services at once. */
export const SENDERS = 5;
/** How long a push service keeps a message for a device that is offline (seconds). */
export const TTL_S = 86_400;
/** How long the readiness markers and the VAPID keys are trusted. */
const KEEP_MS = 60_000;
/** How long a member's notification settings are trusted (a change reaches the phone after it). */
export const PREFS_KEEP_MS = 15_000;
/** The most members whose notification settings are kept at once. */
export const PREFS_MAX = 1_000;

/**
 * The push services' hosts (and their subdomains) an endpoint may name: Firebase Cloud Messaging
 * and Google's other push host (Chrome, and the browsers built on it), Mozilla's autopush
 * (Firefox), Apple's (Safari) and Windows Push Notification Services (Edge); the production hosts
 * of the list pushpad/known-push-services keeps.
 */
export const PUSH_HOSTS = Object.freeze([
	'fcm.googleapis.com',
	'android.googleapis.com',
	'jmt17.google.com',
	'push.services.mozilla.com',
	'push.apple.com',
	'notify.windows.com'
]);

const OK = Object.freeze({ status: 'ok' });

/**
 * Whether the plugin may POST to `endpoint`: https on a push service's host (PUSH_HOSTS) and
 * its own port, or any scheme and port on a host the install named (`extra`).
 * @param {unknown} endpoint @param {readonly string[]} [extra]
 */
export function endpointAllowed(endpoint, extra = []) {
	if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
	let u;
	try {
		u = new URL(endpoint);
	} catch {
		return false;
	}
	if (u.username || u.password) return false;
	const host = u.hostname.toLowerCase();
	if (extra.some((h) => typeof h === 'string' && h.toLowerCase() === host))
		return u.protocol === 'https:' || u.protocol === 'http:';
	if (u.protocol !== 'https:' || u.port !== '') return false;
	return PUSH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/**
 * The devices of a stored entry body that can be sent to: an endpoint and both keys as strings,
 * each endpoint once, MAX_DEVICES at most.
 * @param {any} body
 * @returns {{ endpoint: string, keys: { p256dh: string, auth: string } }[]}
 */
export function pushDevices(body) {
	const list = Array.isArray(body?.devices) ? body.devices : [];
	const seen = new Set();
	const out = [];
	for (const d of list) {
		const endpoint = d?.endpoint;
		const p256dh = d?.keys?.p256dh;
		const auth = d?.keys?.auth;
		if (typeof endpoint !== 'string' || !endpoint || seen.has(endpoint)) continue;
		if (typeof p256dh !== 'string' || typeof auth !== 'string') continue;
		seen.add(endpoint);
		out.push({ endpoint, keys: { p256dh, auth } });
		if (out.length >= MAX_DEVICES) break;
	}
	return out;
}

/** `s` on one line, at most `max` characters (a cut one ends with …). */
export function clip(/** @type {unknown} */ s, max = EXCERPT_MAX) {
	const chars = [...(typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim()];
	if (chars.length <= max) return chars.join('');
	return (
		chars
			.slice(0, max - 1)
			.join('')
			.trimEnd() + '…'
	);
}

/**
 * Where an alert leads, as the inbox links it (notifications.ts notificationPath): the thread,
 * anchored at the reply; the inbox for anything that is not a post (a warning about a profile).
 * @param {any} target
 */
export function alertUrl(target) {
	const at = postPlace(target?.subpath);
	const sn = target?.shortname;
	if (!at || !isShortname(sn) || (at.thread !== null && !isShortname(at.thread)))
		return '/notifications';
	const e = encodeURIComponent;
	if (at.thread === null) return `/t/${e(at.category)}/${e(sn)}`;
	return `/t/${e(at.category)}/${e(at.thread)}#${e(sn)}`;
}

/** The notifier bot's alerts that name who they are about in `actor` (mappers.ts toNotification). */
const ON_BEHALF = ['follow_reply', 'follow_thread', 'follow_search'];

/**
 * Who an alert is from: the record's owner (dmart sets it), except the notifier bot's follow
 * alerts, which name the replier or the thread's author (mappers.ts toNotification).
 * @param {any} n the stored notification @param {string} space
 */
export function alertActor(n, space) {
	const owner = typeof n?.owner_shortname === 'string' ? n.owner_shortname : '';
	const b = n?.payload?.body ?? {};
	if (ON_BEHALF.includes(b.kind) && owner === notifierAccount(space) && isShortname(b.actor))
		return b.actor;
	return owner;
}

/**
 * The phone notification for a stored alert: title, text, where it leads, a tag (a newer alert
 * about the same thread replaces the older one), the language. Null for a kind it can't name.
 * A search alert's words are the notifier bot's only (as in the inbox: mappers.ts toNotification);
 * anyone else's would be words put in the bot's mouth.
 * @param {{ notification: any, locale: 'en' | 'ar', actorName: string, space: string }} i
 */
export function pushMessage(i) {
	const n = i.notification;
	const b = n?.payload?.body ?? {};
	const kind = typeof b.kind === 'string' ? b.kind : 'reply';
	const fromBot = n?.owner_shortname === notifierAccount(i.space);
	const query = fromBot ? b.query : '';
	const title = pushTitle(i.locale, kind, b.action, i.actorName, { query, via: b.via });
	if (!title) return null;
	const at = postPlace(b.target?.subpath);
	// as the inbox: a staff (or private) post's words never travel, except to its own author (a
	// moderation notice, a duplicate mark)
	const quiet =
		!!at && QUIET_TIERS.includes(at.tier) && kind !== 'moderation' && kind !== 'duplicate';
	const tag = at
		? `${at.category}/${at.thread ?? String(b.target?.shortname ?? '')}`
		: String(n?.shortname ?? '');
	return {
		title,
		body: quiet ? '' : clip(b.excerpt),
		url: alertUrl(b.target),
		tag,
		lang: i.locale
	};
}

/**
 * The member whose inbox an event's notification was made in; null for any other event.
 * @param {any} e @param {string} space
 */
export function recipientOf(e, space) {
	if (!e || e.space_name !== space || e.resource_type !== 'content') return null;
	if (e.action_type !== 'create' || !isShortname(e.shortname)) return null;
	if (e.schema_shortname && e.schema_shortname !== 'notification') return null;
	const p = String(e.subpath ?? '')
		.split('/')
		.filter(Boolean);
	return p.length === 2 && p[0] === 'notifications' && isShortname(p[1]) ? p[1] : null;
}

const LOCALES = ['en', 'ar'];

/** @type {{ at: number, ready: boolean } | null} */
let readyCache = null;
/** @type {{ at: number, ready: boolean } | null} */
let notifyReadyCache = null;
/** @type {Map<string, { at: number, body: any }>} member → their stored settings body (null: none) */
const prefsCache = new Map();
/** @type {{ at: number, dir: string, signer: ReturnType<typeof vapidSigner> | null } | null} */
let signerCache = null;

/** Whether "Update forum" wrote the marker (cached KEEP_MS). @param {any} ctx */
async function ready(ctx) {
	if (readyCache && ctx.now() - readyCache.at < KEEP_MS) return readyCache.ready;
	const e = await ctx.loadEntry('/settings', PUSH_READY);
	readyCache = { at: ctx.now(), ready: !!e };
	return readyCache.ready;
}

/**
 * `member`'s notification settings body (null for none, or before "Update forum" wrote their
 * marker), cached PREFS_KEEP_MS; a read that fails is none (the phone gets the alert), not kept.
 * @param {any} ctx @param {string} member
 */
async function notifySettings(ctx, member) {
	if (!notifyReadyCache || ctx.now() - notifyReadyCache.at >= KEEP_MS) {
		const e = await ctx.loadEntry('/settings', NOTIFY_READY);
		notifyReadyCache = { at: ctx.now(), ready: !!e };
	}
	if (!notifyReadyCache.ready) return null;
	const hit = prefsCache.get(member);
	if (hit && ctx.now() - hit.at < PREFS_KEEP_MS) return hit.body;
	let body;
	try {
		const e = await ctx.loadEntry(`/prefs/${member}`, NOTIFY);
		body = e?.payload?.body ?? null;
	} catch (e) {
		ctx.log(`reading ${member}'s notification settings failed: ${String(e)}`);
		return null;
	}
	prefsCache.delete(member);
	if (prefsCache.size >= PREFS_MAX) prefsCache.delete(prefsCache.keys().next().value ?? '');
	prefsCache.set(member, { at: ctx.now(), body });
	return body;
}

/** The VAPID signer of the folder's vapid.json (null, logged, when it can't be read). @param {any} ctx */
function signer(ctx) {
	if (signerCache && signerCache.dir === ctx.dir && ctx.now() - signerCache.at < KEEP_MS)
		return signerCache.signer;
	let s = null;
	try {
		const v = JSON.parse(readFileSync(join(ctx.dir, 'vapid.json'), 'utf8'));
		s = vapidSigner(v, ctx.conf.origin ?? v.subject ?? null, ctx.now);
	} catch (e) {
		ctx.log(`no VAPID keys (run plugins/install.sh again): ${String(e)}`);
	}
	signerCache = { at: ctx.now(), dir: ctx.dir, signer: s };
	return s;
}

/** An endpoint's host, for a log line ('?' when it is no URL). */
function hostOf(/** @type {string} */ endpoint) {
	try {
		return new URL(endpoint).host;
	} catch {
		return '?';
	}
}

/**
 * POSTs one message to one device; 'gone' when the push service says the subscription is no
 * more (404, 410) or its keys can't be used.
 * @param {any} ctx @param {{ endpoint: string, keys: { p256dh: string, auth: string } }} d
 * @param {string} text @param {NonNullable<ReturnType<typeof vapidSigner>>} s
 * @returns {Promise<'sent' | 'gone' | 'failed'>}
 */
async function send(ctx, d, text, s) {
	const host = hostOf(d.endpoint);
	let body;
	try {
		body = encrypt(text, d.keys);
	} catch (e) {
		ctx.log(`a device on ${host} has unusable keys: ${String(e)}`);
		return 'gone';
	}
	try {
		const res = await ctx.fetch(d.endpoint, {
			method: 'POST',
			headers: {
				ttl: String(TTL_S),
				urgency: 'normal',
				'content-encoding': 'aes128gcm',
				'content-type': 'application/octet-stream',
				authorization: s.authorization(d.endpoint)
			},
			body,
			redirect: 'error',
			signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
		});
		await res.arrayBuffer?.().catch(() => {});
		if (res.status === 404 || res.status === 410) return 'gone';
		if (res.status >= 200 && res.status < 300) return 'sent';
		ctx.log(`push to ${host} answered ${res.status}`);
	} catch (e) {
		ctx.log(`push to ${host} failed: ${String(e)}`);
	}
	return 'failed';
}

/**
 * Takes `dead` endpoints out of `member`'s devices entry, read again just before (a device
 * added meanwhile stays). dmart's trusted save: the forum's accounts can't write there.
 * @param {any} ctx @param {string} member @param {string[]} dead
 */
async function prune(ctx, member, dead) {
	try {
		const cur = await ctx.loadEntry(`/prefs/${member}`, PUSH);
		if (!cur) return;
		const body = cur.payload?.body ?? {};
		const list = Array.isArray(body.devices) ? body.devices : [];
		const keep = list.filter((/** @type {any} */ d) => !dead.includes(d?.endpoint));
		if (keep.length === list.length) return;
		const entry = {
			...cur,
			updated_at: dmartDate(ctx.now()),
			payload: { ...(cur.payload ?? {}), body: { ...body, devices: keep } }
		};
		const r = await ctx.callback('save_entry', { entry });
		if (r?.code !== 0) ctx.log(`dropping ${member}'s gone devices failed: ${JSON.stringify(r)}`);
	} catch (e) {
		ctx.log(`dropping ${member}'s gone devices failed: ${String(e)}`);
	}
}

/** @param {any} ctx @param {string} member @returns {Promise<any>} */
async function profileBody(ctx, member) {
	if (!isShortname(member)) return null;
	return (await ctx.loadEntry(`/profiles/${member}`, 'profile'))?.payload?.body ?? null;
}

/**
 * @param {any} e @param {import('./context.mjs').Ctx} ctx
 * @returns {Promise<{ status: string }>}
 */
async function hook(e, ctx) {
	const member = recipientOf(e, ctx.space);
	if (!member) return OK;
	// most members have no devices: one read, and done
	const stored = await ctx.loadEntry(`/prefs/${member}`, PUSH);
	const hosts = Array.isArray(ctx.conf.push_hosts) ? ctx.conf.push_hosts : [];
	const devices = pushDevices(stored?.payload?.body).filter((d) => {
		if (endpointAllowed(d.endpoint, hosts)) return true;
		// said in dmart's log: a browser on a push service missing from PUSH_HOSTS gets nothing
		ctx.log(`not sending to ${hostOf(d.endpoint)}: not a known push service (${member})`);
		return false;
	});
	if (!devices.length) return OK;
	const settings = await ctx.settings();
	if (featuresOf(settings).notifications === false) return OK;
	if (!(await ready(ctx))) return OK;
	const s = signer(ctx);
	if (!s) return OK;

	const n = await ctx.loadEntry(`/notifications/${member}`, e.shortname);
	if (!n || n.payload?.body?.read === true) return OK;
	const b = n.payload?.body ?? {};
	// the member's settings: a group switched off, or their quiet hours, send nothing
	const prefs = await notifySettings(ctx, member);
	if (prefs && (switchedOff(prefs, b.kind, b.action) || inQuietHours(prefs, ctx.now()))) return OK;
	const actor = alertActor(n, ctx.space);
	// a moderation notice about the member's own post (a duplicate mark too) is never muted
	if (b.kind !== 'moderation' && b.kind !== 'duplicate') {
		const mutes = await ctx.loadEntry(`/prefs/${member}`, 'mutes');
		const category = postPlace(b.target?.subpath)?.category ?? '';
		if (mutes && mutedBy(mutes.payload?.body, actor, category)) return OK;
	}
	const mine = await profileBody(ctx, member);
	const theirs = await profileBody(ctx, actor);
	const locale = LOCALES.includes(mine?.locale)
		? mine.locale
		: LOCALES.includes(settings?.default_locale)
			? settings.default_locale
			: 'en';
	const name =
		typeof theirs?.displayname === 'string' && theirs.displayname.trim()
			? theirs.displayname.trim()
			: actor;
	const msg = pushMessage({ notification: n, locale, actorName: name, space: ctx.space });
	if (!msg) return OK;
	const text = JSON.stringify(msg);

	const results = await pool(
		devices.map((d) => () => send(ctx, d, text, s)),
		SENDERS
	);
	const dead = devices.filter((_, i) => results[i] === 'gone').map((d) => d.endpoint);
	if (dead.length) await prune(ctx, member, dead);
	return OK;
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: { type: 'hook', version: VERSION },
	hook,
	// at most once: a failure is logged (protocol.mjs) and never redelivered
	failed: () => OK
};

/** Test seam: forgets the cached markers, keys and settings. */
export function resetForTests() {
	readyCache = null;
	signerCache = null;
	notifyReadyCache = null;
	prefsCache.clear();
}
