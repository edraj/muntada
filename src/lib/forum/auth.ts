// Sign-in, email codes, registration with a permanent username, and password reset (spec §12).
// Every successful sign-in ends in session.signIn(token), which loads the profile and the socket.
import {
	checkExisting,
	createUser,
	login,
	loginBy,
	otpRequest,
	passwordResetConfirm
} from '$lib/dmart/client';
import { redeemInvite } from '$lib/forum/invites';
import { ensureOwnProfile } from '$lib/forum/profiles';
import { i18n } from '$lib/i18n/state.svelte';
import type { Locale } from '$lib/model/types';
import { session } from '$lib/state/session.svelte';

export type UsernameCheck = 'ok' | 'empty' | 'too_long' | 'invalid_chars' | 'reserved';

/**
 * dmart's shortname rule `[a-zA-Zء-ي0-9٠-٩ً-ٟ_]`: Latin letters, digits and `_`, plus
 * U+0621–U+064A (Arabic letters), U+064B–U+065F (harakat) and U+0660–U+0669 (Arabic-Indic
 * digits), which together are the one range U+0621–U+0669.
 */
const USERNAME_CHARS = /^[\w\u0621-\u0669]+$/;
export const USERNAME_MAX = 64;
/** Seconds before a new code may be requested (dmart's otp_resend_after). */
export const RESEND_AFTER_S = 60;

/**
 * dmart reads the shortname `auto` (any case) as "mint a random name": a user or entry created
 * with it would get a random 8-hex shortname instead, so it can never be stored as typed.
 */
const RESERVED = 'auto';

/** The username is checked as typed: it is stored as typed and never changes. */
export function validateUsername(u: string): UsernameCheck {
	if (u.length === 0) return 'empty';
	if (u.length > USERNAME_MAX) return 'too_long';
	if (!USERNAME_CHARS.test(u)) return 'invalid_chars';
	return u.toLowerCase() === RESERVED ? 'reserved' : 'ok';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A light shape check before asking dmart to send a code; dmart has the last word. */
export function looksLikeEmail(v: string): boolean {
	return EMAIL.test(v.trim());
}

/** True when nobody has the username yet (and dmart accepts it). */
export async function usernameAvailable(u: string): Promise<boolean> {
	return (await checkExisting('shortname', u)).unique;
}

/** An identifier with `@` signs in by email, anything else by username. */
export async function loginWithPassword(identifier: string, password: string): Promise<void> {
	const id = identifier.trim();
	const token = id.includes('@')
		? await loginBy({ email: id }, password)
		: await login(id, password);
	await session.signIn(token);
}

export async function requestLoginCode(email: string): Promise<void> {
	await otpRequest('login', email.trim(), i18n.locale);
}

export async function loginWithCode(email: string, code: string): Promise<void> {
	const token = await loginBy({ email: email.trim(), otp: code.trim() });
	await session.signIn(token);
}

export async function requestRegisterCode(email: string): Promise<void> {
	await otpRequest('register', email.trim(), i18n.locale);
}

/** The account was created but signing in afterwards failed: the user should sign in normally. */
export class AccountCreatedError extends Error {
	constructor(cause: unknown) {
		super('The account was created, but signing in failed', { cause });
		this.name = 'AccountCreatedError';
	}
}

/**
 * The account was created but dmart locked it at once: the montada_signup plugin found the sign-up
 * against the forum's rules (sign-ups closed, or no valid invite). Only an admin can unlock it, and
 * its email stays taken meanwhile.
 */
export class AccountLockedError extends Error {
	constructor(cause: unknown) {
		super('The account was created, but it is locked', { cause });
		this.name = 'AccountLockedError';
	}
}

/** dmart's answer to signing in to a deactivated account ("Account has been locked."). */
const ACCOUNT_LOCKED = 110;

/** A username that fails validateUsername; nothing was sent to dmart. */
export class UsernameError extends Error {
	readonly check: Exclude<UsernameCheck, 'ok'>;
	constructor(check: Exclude<UsernameCheck, 'ok'>) {
		super(`Invalid username (${check})`);
		this.name = 'UsernameError';
		this.check = check;
	}
}

/**
 * Self-registration: `/user/create` with the emailed code (dmart gives the account exactly
 * USER_CREATE_DEFAULT_ROLE; we never send roles), then sign in, then the forum profile.
 * The username is validated first, so a reserved or invalid one never reaches dmart.
 * `invite`: the code of the invite link it came with, sent in the account's payload (the
 * montada_signup plugin checks it there) and recorded on the invite once signed in.
 */
export async function register(i: {
	username: string;
	email: string;
	displayname: string;
	password: string;
	code: string;
	locale: Locale;
	invite?: string | null;
}): Promise<void> {
	const check = validateUsername(i.username);
	if (check !== 'ok') throw new UsernameError(check);
	const displayname = i.displayname.trim();
	await createUser(i.username, {
		email: i.email.trim(),
		email_otp: i.code.trim(),
		password: i.password,
		displayname: { [i.locale]: displayname },
		...(i.invite ? { payload: { content_type: 'json', body: { invite: i.invite } } } : {})
	});
	try {
		await session.signIn(await login(i.username, i.password));
	} catch (e) {
		if ((e as { code?: unknown } | null)?.code === ACCOUNT_LOCKED) throw new AccountLockedError(e);
		throw new AccountCreatedError(e);
	}
	if (i.invite) {
		try {
			await redeemInvite(i.invite);
		} catch (e) {
			// the account is fine; the invite just counts one use less (an admin sees the member)
			console.warn('montada: could not record the use of the invite', e);
		}
	}
	try {
		await ensureOwnProfile(i.username, displayname || i.username);
	} catch (e) {
		// Signed in already; session.signIn retries the profile on the next sign-in.
		console.warn('montada: could not create the forum profile', e);
	}
}

export async function requestResetCode(email: string): Promise<void> {
	await otpRequest('reset', email.trim(), i18n.locale);
}

export async function resetPassword(i: {
	email: string;
	code: string;
	password: string;
}): Promise<void> {
	await passwordResetConfirm({ email: i.email.trim(), otp: i.code.trim(), password: i.password });
}

const AUTH_PAGE = /^\/(login|register|reset)(\/|$)/;
const PROBE = 'http://montada.invalid';

/**
 * The `?next=` target, if it is an internal path; otherwise `/`. Refuses `//host`, backslashes
 * and control characters (browsers turn `/\host` and `/<tab>/host` into `//host`), anything
 * that resolves off-site, and the auth pages themselves (no sign-in loops). The checks that
 * matter are repeated on the parsed path, because parsing collapses dot segments
 * (`/.//host`, `/%2e//host`, `/x/..//host` all become `//host`). Returns the normalized path
 * with its search and hash.
 */
export function safeNext(next: string | null | undefined): `/${string}` {
	if (!next || !next.startsWith('/') || next.startsWith('//')) return '/';
	for (const ch of next) {
		const c = ch.charCodeAt(0);
		if (c < 0x20 || c === 0x7f || ch === '\\') return '/';
	}
	let url: URL;
	try {
		url = new URL(next, PROBE);
	} catch {
		return '/';
	}
	const path = url.pathname;
	if (url.origin !== PROBE || !path.startsWith('/') || path.startsWith('//')) return '/';
	if (path.includes('\\') || AUTH_PAGE.test(path)) return '/';
	return `${path}${url.search}${url.hash}` as `/${string}`;
}

export interface AuthErrorView {
	/** i18n key of the message to show. */
	key: string;
	/** dmart's own message, shown under it when the key is the generic one. */
	detail: string | null;
}

const CODE_KEYS: Record<number, string> = {
	10: 'auth.error_credentials',
	11: 'auth.error_unverified',
	110: 'auth.error_locked',
	115: 'auth.error_code_needed',
	103: 'auth.error_wait',
	307: 'auth.error_code',
	308: 'auth.error_code',
	104: 'auth.error_code',
	// dmart answers an invalid sign-up code with SESSION (50)
	50: 'auth.error_code',
	13: 'auth.error_password_rules',
	17: 'auth.error_password_rules',
	400: 'auth.error_taken',
	409: 'auth.error_taken',
	415: 'auth.error_taken'
};

/** A translated message for any sign-in / sign-up / reset failure. */
export function authError(e: unknown): AuthErrorView {
	if (e instanceof AccountCreatedError) return { key: 'auth.error_created_sign_in', detail: null };
	if (e instanceof AccountLockedError) return { key: 'invites.locked_at_signup', detail: null };
	if (e instanceof UsernameError) return { key: `auth.username_${e.check}`, detail: null };
	const d = (e ?? {}) as { code?: unknown; type?: unknown; message?: unknown };
	const message = typeof d.message === 'string' && d.message ? d.message : null;
	if (d.type === 'network') return { key: 'common.error_offline', detail: null };
	const key = typeof d.code === 'number' ? CODE_KEYS[d.code] : undefined;
	if (key) return { key, detail: key === 'auth.error_taken' ? message : null };
	return { key: 'auth.error_generic', detail: message };
}
