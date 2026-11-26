/*
 * Invite links (round 2): an admin makes a link `/register?invite=<code>` that lets a few people
 * sign up while the forum's sign-up mode is `invite`. Each invite is the entry /invites/<code>
 * (schema `invite`): how many sign-ups it takes, when it ends, whether it was revoked. Its code is
 * its shortname, 120 random bits, so visitors may read one invite by its exact name but never list
 * the folder (dmart lists only through a `query` grant; visitors hold `view` alone there).
 *
 * Each sign-up that used it is a `json` attachment on the invite. The new member writes one once
 * signed in, and it counts for its owner (set by dmart, so unforgeable): nobody counts a use for
 * someone else, and its name doesn't matter (a member can't block another's record by taking its
 * name first). The montada_signup plugin (plugins/montada/lib/signup.mjs, which repeats these rules)
 * writes one as the forum's notifier bot while it checks the sign-up, named after the new member
 * (deterministic: a second write of it is refused, never counted twice); it counts for the member
 * it names. Each member counts once. Pure rules here.
 */

import { isShortname } from './paths';

/** A code: 120 random bits as 30 lowercase hex digits (a dmart shortname). */
export const INVITE_CODE = /^[0-9a-f]{30}$/;
/** The most sign-ups one invite takes (the invite schema's maximum). */
export const INVITE_USES_MAX = 100;
/** How long a new invite lasts, in days; null: until revoked. */
export const INVITE_EXPIRIES = [1, 7, 30, null] as const;
export type InviteExpiry = (typeof INVITE_EXPIRIES)[number];
/** What the create form starts with. */
export const DEFAULT_EXPIRY: InviteExpiry = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** An invite's stored body (/invites/<code>, schema `invite`). Times are epoch milliseconds. */
export interface InviteBody {
	max_uses: number;
	/** When it stops working; missing: never. */
	expires_at?: number;
	revoked?: boolean;
	revoked_at?: number;
}

export interface Invite {
	code: string;
	maxUses: number;
	/** Epoch ms; null: never. */
	expiresAt: number | null;
	revoked: boolean;
	/** Who made it (dmart's owner of the entry). */
	creator: string;
	createdAt: Date;
	/** The members who signed up with it, once each. */
	uses: string[];
}

/** What a code is good for now: a valid invite lets someone sign up. */
export type InviteState = 'valid' | 'expired' | 'used_up' | 'revoked';

/** Whether `s` has the shape of a code (anything else is never looked up). */
export function isInviteCode(s: unknown): s is string {
	return typeof s === 'string' && INVITE_CODE.test(s);
}

/** A fresh code: 15 bytes from `fill` (crypto.getRandomValues unless given), as hex. */
export function newInviteCode(
	fill: (b: Uint8Array<ArrayBuffer>) => Uint8Array = (b) => crypto.getRandomValues(b)
): string {
	const b = fill(new Uint8Array(15));
	return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** The uses a create form may ask for: a whole number from 1 to INVITE_USES_MAX. */
export function validMaxUses(n: unknown): n is number {
	return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= INVITE_USES_MAX;
}

/** The body a new invite stores. */
export function newInviteBody(maxUses: number, expiry: InviteExpiry, now: number): InviteBody {
	if (!validMaxUses(maxUses)) throw new Error('invites.err_uses');
	return {
		max_uses: maxUses,
		...(expiry === null ? {} : { expires_at: now + expiry * DAY_MS })
	};
}

/**
 * A stored body as the app reads it; null when it is not an invite (no whole `max_uses` from 1 to
 * INVITE_USES_MAX).
 */
export function readInviteBody(raw: unknown): InviteBody | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	if (!validMaxUses(o.max_uses)) return null;
	const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
	const out: InviteBody = { max_uses: o.max_uses };
	const exp = num(o.expires_at);
	if (exp !== undefined) out.expires_at = exp;
	if (o.revoked === true) {
		out.revoked = true;
		const at = num(o.revoked_at);
		if (at !== undefined) out.revoked_at = at;
	}
	return out;
}

/**
 * The members a list of attachments says signed up with an invite: each `json` attachment counts
 * for its owner, or, when the forum's notifier bot owns it (the plugin wrote it on the new member's
 * behalf), for the member it is named after. Sorted, once each.
 */
export function redeemersOf(
	attachments: readonly { resource_type?: unknown; shortname?: unknown; owner?: unknown }[],
	notifier: string
): string[] {
	const out = new Set<string>();
	for (const a of attachments) {
		if (a.resource_type !== undefined && a.resource_type !== 'json') continue;
		if (typeof a.owner !== 'string' || !a.owner) continue;
		const user = a.owner === notifier ? a.shortname : a.owner;
		if (typeof user === 'string' && isShortname(user) && user !== notifier) out.add(user);
	}
	return [...out].sort();
}

/**
 * What an invite is good for at `now` with `uses` sign-ups counted: revoked first, then expired,
 * then used up.
 */
export function inviteState(
	i: { maxUses: number; expiresAt: number | null; revoked: boolean },
	uses: number,
	now: number
): InviteState {
	if (i.revoked) return 'revoked';
	if (i.expiresAt !== null && i.expiresAt <= now) return 'expired';
	if (uses >= i.maxUses) return 'used_up';
	return 'valid';
}

/** The sign-up link of a code: the site's origin and the sign-up page's path (base included). */
export function inviteLink(origin: string, registerPath: string, code: string): string {
	return `${origin.replace(/\/+$/, '')}${registerPath}?invite=${encodeURIComponent(code)}`;
}

/** Why the montada_signup plugin locked a self-registered account (its `signup_lock.reason`). */
export const LOCK_REASONS = [
	'closed',
	'no_code',
	'unknown_code',
	'revoked',
	'expired',
	'used_up'
] as const;
export type LockReason = (typeof LOCK_REASONS)[number];

/**
 * The plugin's mark on an account it locked at sign-up (`payload.body.signup_lock` of the user):
 * its reason, or null when there is none (or not one the app knows: 'other').
 */
export function signupLockOf(payloadBody: unknown): LockReason | 'other' | null {
	const lock = (payloadBody as { signup_lock?: unknown } | null | undefined)?.signup_lock;
	if (!lock || typeof lock !== 'object') return null;
	const r = (lock as { reason?: unknown }).reason;
	return (LOCK_REASONS as readonly unknown[]).includes(r) ? (r as LockReason) : 'other';
}
