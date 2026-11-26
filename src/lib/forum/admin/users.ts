// Back-office user management: forum members live in dmart's `management` space (/users).
// What a forum admin may do there (verified live, spec §19):
// - view, query and update only accounts holding `<space>_member` (a row filter);
// - never their email, msisdn, password, type or groups;
// - set roles or is_active only on accounts whose every role and group the admin can grant
//   (the `<space>_*` roles and the custom roles `<space>_cr_<key>`, no groups), and never on
//   its own account;
// - invite (create) a passwordless account that holds `<space>_member`.
// The service refuses those cases itself before calling dmart (defense in depth), and the
// users table disables them (manageBlock).
import { getConfig } from '$lib/config';
import {
	DmartError,
	create,
	getEntry,
	query,
	update,
	type ResponseRecord
} from '$lib/dmart/client';
import { NAMES_CHUNK } from '$lib/dmart/limits';
import { isServiceAccount } from '$lib/model/names';
import {
	FOREIGN_ROLES,
	NOT_FOUND,
	SELF,
	SUSPENDED,
	holdsForeign,
	manageable
} from '$lib/forum/accounts';
import { logAction } from '$lib/forum/modlog';
import { setUnlisted } from '$lib/forum/unlisted';
import { CUSTOM_ROLE_KEY, customRoleKeyOf, customRoleName } from '$lib/model/customRoles';
import { signupLockOf, type LockReason } from '$lib/model/invites';
import { parseDmartDate } from '$lib/model/mappers';
import { SUSPENSION, standingPath } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { forumRoleOf, isSuspended } from '$lib/model/tiers';
import type { AccountRole, ForumRole } from '$lib/model/types';

export interface ForumUser {
	shortname: string;
	displayname: string;
	email: string | null;
	role: ForumRole;
	banned: boolean;
	createdAt: Date;
	/** Every role the account holds (forum and other). */
	roles: string[];
	groups: string[];
	/** The keys of the forum's custom roles (`<space>_cr_<key>`) the account holds, sorted. */
	custom: string[];
	/** Suspended (feature 7): holds the suspended role in place of its forum roles. */
	suspended: boolean;
	/**
	 * Locked at sign-up by the montada_signup plugin (round 2: sign-ups closed, or no valid invite),
	 * and why; null for any other account (one banned here is `banned` without it).
	 */
	signupLock: LockReason | 'other' | null;
}

export type StaffRole = AccountRole;

export { FOREIGN_ROLES, NOT_FOUND, SELF, SUSPENDED };

export const USERS_PAGE = 25;
const MGMT = { space: 'management' } as const;
const USERS = '/users';
const LADDER = ['member', 'moderator', 'admin'] as const;
// The shortname rule of global constraints, ^[a-zA-Zء-ي0-9٠-٩ً-ٟ_]{1,64}$ (escaped for the linter).
const SHORTNAME = /^[\u064B-\u065Fa-zA-Z\u0621-\u064A0-9\u0660-\u0669_]{1,64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const space = () => getConfig().space;
// a suspended account holds the suspended role in place of the member role (feature 7)
const memberFilter = (s: string) => `@roles:${s}_member|${s}_suspended`;

export function isValidUsername(s: string): boolean {
	return SHORTNAME.test(s);
}

export function isValidEmail(s: string): boolean {
	return EMAIL.test(s);
}

/** The keys of `space`'s custom roles among `roles`, sorted, once each. */
function customKeysOf(roles: readonly string[], space: string): string[] {
	const keys = roles.map((r) => customRoleKeyOf(r, space)).filter((k): k is string => k !== null);
	return [...new Set(keys)].sort();
}

/**
 * The account's next roles: every role that is neither a forum ladder role nor one of the
 * forum's custom roles is kept, then the ladder for `role`, then the custom role of each of
 * `customKeys`, sorted. One list, so the ladder and the custom roles change in one write.
 */
export function nextRoles(
	current: string[],
	space: string,
	role: StaffRole,
	customKeys: readonly string[]
): string[] {
	const ladder = LADDER.map((r) => `${space}_${r}`);
	const kept = current.filter((r) => !ladder.includes(r) && customRoleKeyOf(r, space) === null);
	const custom = [...new Set(customKeys)].sort().map((k) => customRoleName(space, k));
	return [...new Set([...kept, ...rolesForForumRole(space, role), ...custom])];
}

/**
 * Why the users table must not offer role or ban changes on `u`, or null when it may. `known`:
 * every custom role definition's key, retired included (the settings' `custom_roles`).
 */
export function manageBlock(
	u: ForumUser,
	me: string | null,
	known: readonly string[]
): 'self' | 'foreign' | null {
	if (me && u.shortname === me) return 'self';
	return holdsForeign(u, space(), known) ? 'foreign' : null;
}

/**
 * Free text for a users query, stripped of search syntax: selectors (`@`, `:`), grouping,
 * alternation, quotes, negation and the `or`/`and` keywords. dmart's row filter applies
 * regardless; this keeps the text from changing what the query means.
 */
function freeText(s: string | undefined): string {
	return (s ?? '')
		.split(/\s+/)
		.map((w) => w.replace(/[@:()|"'\\*]/g, '').replace(/^-+/, ''))
		.filter((w) => w !== '' && !/^(or|and)$/i.test(w))
		.join(' ');
}

type Translation = { en?: string | null; ar?: string | null; ku?: string | null };

/** The account's payload body (the plugin's sign-up lock mark lives there), {} without one. */
function payloadBody(a: Record<string, unknown>): Record<string, unknown> {
	const body = (a.payload as { body?: unknown } | undefined)?.body;
	return body && typeof body === 'object' && !Array.isArray(body)
		? (body as Record<string, unknown>)
		: {};
}

export function toForumUser(rec: ResponseRecord, s: string): ForumUser {
	const a = (rec.attributes ?? {}) as Record<string, unknown>;
	const dn = (a.displayname ?? {}) as Translation;
	const roles = Array.isArray(a.roles) ? (a.roles as string[]) : [];
	const groups = Array.isArray(a.groups) ? (a.groups as string[]) : [];
	const banned = a.is_active === false;
	return {
		shortname: rec.shortname,
		displayname: dn.en || dn.ar || dn.ku || rec.shortname,
		email: typeof a.email === 'string' && a.email ? a.email : null,
		role: forumRoleOf(roles, s),
		banned,
		createdAt: typeof a.created_at === 'string' ? parseDmartDate(a.created_at) : new Date(0),
		roles,
		groups,
		custom: customKeysOf(roles, s),
		suspended: isSuspended(roles, s),
		signupLock: banned ? signupLockOf(payloadBody(a)) : null
	};
}

/**
 * Forum accounts (holding `<space>_member`), newest first, matching the optional free text.
 * `role`: a custom role key, to list only the accounts holding that role (anything that is not
 * a valid key is ignored).
 */
export async function listForumUsers(o: {
	search?: string;
	offset?: number;
	limit?: number;
	role?: string;
}): Promise<{ items: ForumUser[]; total: number }> {
	const s = space();
	const { records, total } = await query(
		{
			type: 'search',
			subpath: USERS,
			filter_types: ['user'],
			search: [
				memberFilter(s),
				o.role && CUSTOM_ROLE_KEY.test(o.role) ? `@roles:${customRoleName(s, o.role)}` : '',
				freeText(o.search)
			]
				.filter(Boolean)
				.join(' '),
			sort_by: 'created_at',
			sort_type: 'descending',
			offset: o.offset ?? 0,
			limit: o.limit ?? USERS_PAGE,
			retrieve_total: true,
			// the sign-up lock's mark (round 2)
			retrieve_json_payload: true
		},
		MGMT
	);
	return { items: records.map((r) => toForumUser(r, s)), total: Math.max(total, records.length) };
}

const STAFF_PAGE = 1000;

/**
 * The accounts among `users` the caller can see, by shortname: one query per 500 names, sent
 * together. A forum admin sees only accounts holding `<space>_member` (dmart's row filter), so
 * an account missing here is gone or outside the forum. A failed query throws (never read as
 * "gone").
 */
export async function forumAccounts(users: string[]): Promise<Map<string, ForumUser>> {
	const s = space();
	const names = [...new Set(users.filter((u) => u !== ''))];
	const chunks: string[][] = [];
	for (let i = 0; i < names.length; i += NAMES_CHUNK) chunks.push(names.slice(i, i + NAMES_CHUNK));
	const pages = await Promise.all(
		chunks.map(
			async (chunk) =>
				(
					await query(
						{
							type: 'search',
							subpath: USERS,
							filter_types: ['user'],
							filter_shortnames: chunk,
							limit: chunk.length,
							retrieve_json_payload: true
						},
						MGMT
					)
				).records
		)
	);
	const out = new Map<string, ForumUser>();
	pages.forEach((records, i) => {
		for (const r of records)
			if (chunks[i].includes(r.shortname)) out.set(r.shortname, toForumUser(r, s));
	});
	return out;
}

/** Shortnames of every visible account holding any of `roles` (none asked for: none). */
async function holdersOf(roles: readonly string[]): Promise<string[]> {
	if (!roles.length) return [];
	const out: string[] = [];
	for (let offset = 0; ; offset += STAFF_PAGE) {
		const { records } = await query(
			{
				type: 'search',
				subpath: USERS,
				filter_types: ['user'],
				search: `@roles:${roles.join('|')}`,
				sort_by: 'shortname',
				sort_type: 'ascending',
				offset,
				limit: STAFF_PAGE,
				retrieve_total: false
			},
			MGMT
		);
		out.push(...records.map((r) => r.shortname));
		if (records.length < STAFF_PAGE) return [...new Set(out)];
	}
}

/**
 * Shortnames of every visible account holding the forum's moderator or admin role, but the
 * forum's service accounts (the scheduled-jobs account holds the admin role: a forum admin never
 * sees it, a dmart global admin would).
 */
export async function staffShortnames(): Promise<string[]> {
	const s = space();
	return (await holdersOf([`${s}_moderator`, `${s}_admin`])).filter((u) => !isServiceAccount(u, s));
}

/**
 * Shortnames of every visible account holding the custom role of any of `keys` (one paged
 * `@roles:` query). Anything that is not a custom role key is left out.
 */
export function customRoleHolders(keys: readonly string[]): Promise<string[]> {
	const s = space();
	const valid = [...new Set(keys)].filter((k) => CUSTOM_ROLE_KEY.test(k));
	return holdersOf(valid.map((k) => customRoleName(s, k)));
}

/**
 * Replaces the account's forum roles, in one write: the ladder for `role` and the custom roles
 * of `customKeys` (every other custom role of the forum comes off), keeping its other roles.
 * `known`: every custom role definition's key, retired included. Refused without writing, as
 * manageable says, and for a custom key without a definition (`membertags.err_custom_role`):
 * the account would then hold a role from outside the forum.
 */
export async function setForumRoles(
	user: string,
	role: StaffRole,
	customKeys: readonly string[],
	known: readonly string[]
): Promise<void> {
	const { roles } = await manageable(user, known);
	const s = space();
	// a suspension holds the account's roles: they change once it is lifted; but when its record
	// (the roles to give back) is gone, setting the roles here is how the suspension ends
	const suspended = isSuspended(roles, s);
	if (suspended && (await getEntry('content', standingPath(user), SUSPENSION)))
		throw new DmartError(`${user} is suspended`, 403, SUSPENDED, null);
	if (customKeys.some((k) => !CUSTOM_ROLE_KEY.test(k) || !known.includes(k)))
		throw new Error('membertags.err_custom_role');
	const next = nextRoles(roles, s, role, customKeys).filter((r) => r !== `${s}_suspended`);
	await update('user', USERS, user, { roles: next }, MGMT);
	const change = roleChange(roles, next, s);
	if (change) await logAction({ action: 'role', member: user, detail: change });
}

/**
 * What a role write changed, for the moderation log (pure): the forum role and the custom role
 * keys before and after, or null when neither changed.
 */
export function roleChange(
	before: readonly string[],
	after: readonly string[],
	s: string
): { from: ForumRole; to: ForumRole; custom_from: string[]; custom_to: string[] } | null {
	const from = forumRoleOf([...before], s);
	const to = forumRoleOf([...after], s);
	const cf = customKeysOf(before, s);
	const ct = customKeysOf(after, s);
	if (from === to && cf.join(',') === ct.join(',')) return null;
	return { from, to, custom_from: cf, custom_to: ct };
}

/**
 * Ban (is_active: false: sign-in refused, open sessions end) or unban the account. `known`:
 * every custom role definition's key, retired included. A banned account's profile leaves the
 * members directory (unlisted.ts): it is unlisted before the ban and listed again after the
 * unban, so a write that fails halfway leaves the account hidden, never listed while banned.
 */
export async function setBanned(
	user: string,
	banned: boolean,
	known: readonly string[]
): Promise<void> {
	await manageable(user, known);
	if (banned) {
		await setUnlisted(user, true);
		// a ban is a ban: a sign-up lock mark (which a sign-up can also plant in its own payload)
		// goes, so the account never reads as "locked at sign-up" or offers Activate
		const mark = await signupMarkCleared(user);
		await update('user', USERS, user, { is_active: false, ...mark }, MGMT);
		await logAction({ action: 'ban', member: user });
		return;
	}
	await update('user', USERS, user, { is_active: true }, MGMT);
	try {
		await setUnlisted(user, false);
	} finally {
		// the unban happened: it is logged even when listing the profile again failed (that error
		// still reaches the admin; a second unban or "Update forum" lists it)
		await logAction({ action: 'unban', member: user });
	}
}

/**
 * The part of an account write that takes the montada_signup plugin's mark off its payload (dmart
 * merges an update's body into the stored one: a null takes the key out); {} when it has none.
 */
async function signupMarkCleared(user: string): Promise<Record<string, unknown>> {
	const { records } = await query(
		{
			type: 'search',
			subpath: USERS,
			filter_types: ['user'],
			filter_shortnames: [user],
			limit: 1,
			retrieve_json_payload: true
		},
		MGMT
	);
	const rec = records.find((r) => r.shortname === user);
	const body = rec ? payloadBody((rec.attributes ?? {}) as Record<string, unknown>) : {};
	if (body.signup_lock === undefined || body.signup_lock === null) return {};
	return { payload: { content_type: 'json', body: { ...body, signup_lock: null } } };
}

/**
 * Lets in an account the montada_signup plugin locked at sign-up: active again, the plugin's mark
 * taken off (a later ban then reads as a ban), and its profile listed when it has one. Its own
 * password works again at once. Refused as setBanned is (manageable). Not a moderation action:
 * nothing goes to the log.
 */
export async function activateAccount(user: string, known: readonly string[]): Promise<void> {
	await manageable(user, known);
	const mark = await signupMarkCleared(user);
	await update('user', USERS, user, { is_active: true, ...mark }, MGMT);
	await setUnlisted(user, false);
}

/**
 * Creates a passwordless account holding the member role. dmart refuses admin-set passwords,
 * so the invitee sets one through "forgot password" with this email.
 */
export async function inviteUser(i: {
	username: string;
	email: string;
	displayname: string;
}): Promise<void> {
	const username = i.username.trim();
	const email = i.email.trim();
	if (!isValidUsername(username))
		throw new DmartError('invalid username', 400, 'invalid_username', null);
	if (!isValidEmail(email)) throw new DmartError('invalid email', 400, 'invalid_email', null);
	const name = i.displayname.trim() || username;
	await create(
		'user',
		USERS,
		username,
		{
			is_active: true,
			email,
			displayname: { en: name, ar: name },
			roles: rolesForForumRole(space(), 'member')
		},
		MGMT
	);
}
