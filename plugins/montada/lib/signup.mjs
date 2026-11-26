// montada_signup: an after-hook on account creates in dmart's `management` space, run before
// `/user/create` answers (`concurrent: false`) and never redelivered (`at_most_once: true`). It
// enforces the forum's sign-up mode (`access.signup` of /settings/forum) on self-registrations, the
// only ones whose event names the new account as its actor (an admin's invite names the admin, and
// is left alone):
// - `open`: nothing;
// - `closed`: the account is locked (`is_active: false`);
// - `invite`: the sign-up form sends the code of its invite link in `payload.body.invite`. With no
//   code, or one that names no invite, or a revoked, expired or used-up one, the account is
//   locked. Otherwise its use is recorded on the invite: a `json` attachment named after the new
//   member, written as the forum's notifier bot (deterministic, so it is never counted twice; the
//   member's own record, written once it is signed in, counts for the same member).
// dmart has no before-hook for self-registration (probe §3), so locking the account before
// `/user/create` answers is the lever: its token is dead at once and sign-in answers "Account has
// been locked." The lock is a trusted `update_user` that also marks the account's payload with
// `signup_lock: { reason, at }`, so the admin's Users page can say why and reactivate it (the
// email stays taken by the locked account).
//
// One worker serves every sign-up in turn, so two sign-ups can't both take an invite's last use.
// It does nothing until "Update forum" has written the forum's invites marker. It locks only on a
// positive finding: when what it must read can't be read (the forum's settings, the invite's uses),
// it lets the sign-up through and logs why; the member then records its own use, as without the
// plugin.
import { alreadyExists, failureOf } from './context.mjs';
import { isShortname, notifierAccount } from './forum.mjs';

export const VERSION = '1.0.0';
const OK = Object.freeze({ status: 'ok' });

/** The marker "Update forum" writes once invites exist (model/paths.ts INVITES_READY). */
export const INVITES_READY = 'invites_ready';
/** A code: 120 random bits as 30 lowercase hex digits (model/invites.ts INVITE_CODE). */
export const INVITE_CODE = /^[0-9a-f]{30}$/;
/** The most sign-ups one invite takes (model/invites.ts INVITE_USES_MAX). */
const USES_MAX = 100;

/**
 * The new account's name when the event is a self-registration: an account created in
 * `management/users` whose event actor is that account. Null for anything else.
 * @param {any} e
 */
export function selfRegistration(e) {
	if (!e || e.resource_type !== 'user' || e.action_type !== 'create') return null;
	if (e.space_name !== 'management') return null;
	if (String(e.subpath ?? '').replace(/^\/+|\/+$/g, '') !== 'users') return null;
	if (!isShortname(e.shortname) || e.user_shortname !== e.shortname) return null;
	return /** @type {string} */ (e.shortname);
}

/**
 * The members an invite's attachments say signed up with it (model/invites.ts redeemersOf): each
 * `json` attachment counts for its owner, or, when the notifier owns it (this plugin wrote it),
 * for the member it is named after.
 * @param {any} attachments dmart's `attachments` of the entry ({ json: [records] })
 * @param {string} notifier
 */
export function redeemers(attachments, notifier) {
	const out = new Set();
	const list = Array.isArray(attachments?.json) ? attachments.json : [];
	for (const r of list) {
		const owner = r?.attributes?.owner_shortname;
		if (typeof owner !== 'string' || !owner) continue;
		const user = owner === notifier ? r?.shortname : owner;
		if (isShortname(user) && user !== notifier) out.add(user);
	}
	return [...out].sort();
}

/**
 * What to do with a self-registration (pure). `invite` is the stored invite entry (null when
 * there is none), `uses` who signed up with it so far (null when unknown).
 * @param {{ mode: unknown, code: unknown, invite: any, uses: string[] | null, user: string,
 *   now: number }} i
 * @returns {{ do: 'nothing' } | { do: 'lock', reason: string } | { do: 'accept', record: boolean }}
 */
export function judge(i) {
	if (i.mode === 'closed') return { do: 'lock', reason: 'closed' };
	if (i.mode !== 'invite') return { do: 'nothing' };
	if (typeof i.code !== 'string' || !INVITE_CODE.test(i.code))
		return { do: 'lock', reason: 'no_code' };
	const body = i.invite?.payload?.body;
	const max = body?.max_uses;
	if (
		!i.invite ||
		i.invite.payload?.schema_shortname !== 'invite' ||
		!Number.isInteger(max) ||
		max < 1 ||
		max > USES_MAX
	)
		return { do: 'lock', reason: 'unknown_code' };
	if (body.revoked === true) return { do: 'lock', reason: 'revoked' };
	if (typeof body.expires_at === 'number' && body.expires_at <= i.now)
		return { do: 'lock', reason: 'expired' };
	// uses unknown: let it through; the member records its own use
	if (i.uses === null) return { do: 'accept', record: true };
	if (i.uses.includes(i.user)) return { do: 'accept', record: false };
	if (i.uses.length >= max) return { do: 'lock', reason: 'used_up' };
	return { do: 'accept', record: true };
}

/**
 * The account as `update_user` stores it once locked: inactive, its payload marked with why.
 * @param {any} account what load_user gave @param {string} reason @param {number} now
 */
export function lockedAccount(account, reason, now) {
	const payload = account?.payload && typeof account.payload === 'object' ? account.payload : {};
	const body = payload.body && typeof payload.body === 'object' ? payload.body : {};
	return {
		...account,
		is_active: false,
		payload: {
			...payload,
			content_type: 'json',
			body: { ...body, signup_lock: { reason, at: now } }
		}
	};
}

/**
 * @param {import('./context.mjs').Ctx} ctx @param {any} account @param {string} reason
 */
async function lock(ctx, account, reason) {
	const r = await ctx.callback('update_user', {
		user: lockedAccount(account, reason, ctx.now())
	});
	if (r?.code === 0) ctx.log(`locked the sign-up of ${account.shortname} (${reason})`);
	else ctx.log(`could not lock the sign-up of ${account.shortname}: ${JSON.stringify(r)}`);
	return OK;
}

/**
 * Who signed up with the invite so far, read as the notifier bot (null when it can't be read).
 * @param {import('./context.mjs').Ctx} ctx @param {string} code
 */
async function usesOf(ctx, code) {
	try {
		const tok = await ctx.token();
		if (!tok) return null;
		const j = await ctx.entry('/invites', code, tok);
		if (j.http !== 200 || j.shortname !== code) {
			ctx.log(
				`could not read the uses of invite ${code.slice(0, 6)}…: ${JSON.stringify(failureOf(j))}`
			);
			return null;
		}
		return redeemers(j.attachments, ctx.conf.bot || notifierAccount(ctx.space));
	} catch (e) {
		ctx.log(`could not read the uses of invite ${code.slice(0, 6)}…: ${String(e)}`);
		return null;
	}
}

/**
 * Records `user`'s use of the invite as the notifier bot; "already there" counts as done. A
 * failure is logged only: the member's own record follows its first sign-in.
 * @param {import('./context.mjs').Ctx} ctx @param {string} code @param {string} user
 */
async function record(ctx, code, user) {
	try {
		const tok = await ctx.token();
		if (!tok) return;
		const r = await ctx.request(
			'create',
			{
				resource_type: 'json',
				subpath: `/invites/${code}`,
				shortname: user,
				attributes: {
					is_active: true,
					payload: { content_type: 'json', body: { at: ctx.now() } }
				}
			},
			tok
		);
		if (r.status !== 'success' && !alreadyExists(r))
			ctx.log(`recording ${user}'s use of an invite failed: ${JSON.stringify(failureOf(r))}`);
	} catch (e) {
		ctx.log(`recording ${user}'s use of an invite failed: ${String(e)}`);
	}
}

/**
 * @param {any} e @param {import('./context.mjs').Ctx} ctx
 * @returns {Promise<{ status: string, message?: string }>}
 */
async function hook(e, ctx) {
	try {
		const user = selfRegistration(e);
		if (!user) return OK;
		// read fresh for every sign-up: an admin's switch of mode applies to the next one
		if (!(await ctx.loadEntry('/settings', INVITES_READY))) return OK;
		const forum = await ctx.loadEntry('/settings', 'forum');
		const mode = forum?.payload?.body?.access?.signup;
		if (mode !== 'invite' && mode !== 'closed') return OK;
		const account = await ctx.callback('load_user', { shortname: user });
		if (!account || typeof account !== 'object' || account.shortname !== user) return OK;
		if (account.is_active === false) return OK;
		const code = account.payload?.body?.invite;
		const valid = typeof code === 'string' && INVITE_CODE.test(code);
		const invite = mode === 'invite' && valid ? await ctx.loadEntry('/invites', code) : null;
		const uses = invite ? await usesOf(ctx, code) : null;
		const verdict = judge({ mode, code, invite, uses, user, now: ctx.now() });
		if (verdict.do === 'lock') return await lock(ctx, account, verdict.reason);
		if (verdict.do === 'accept' && verdict.record && valid) await record(ctx, code, user);
		return OK;
	} catch (err) {
		ctx.log(`could not judge a sign-up, let through: ${String(err)}`);
		return OK;
	}
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: { type: 'hook', version: VERSION },
	hook,
	failed: () => OK
};
