// Member tags admin data (spec "Data"): `/groups/<key>`, `/people/<user>` and `/badges/<user>`
// entries, and `/settings/badges_status`. Plain reads and single-entry writes only, with no
// bookkeeping, so bookkeeping.ts, groups.ts, people.ts and memberTags.ts can all build on it
// without importing each other in a circle.
//
// What dmart stores is read through the parsers here ONLY. dmart's `update` deep-merges the
// sent body into the stored one and drops every key sent as null, so a group saved with "no
// role" comes back with no `role` key, and a cleared status with no `since` (both read as null).
import { DmartError, create, getEntry, query, remove, update } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { NAMES_CHUNK } from '$lib/dmart/limits';
import { CUSTOM_ROLE_KEY } from '$lib/model/customRoles';
import { BADGES_STATUS, SUB } from '$lib/model/paths';
import type { AccountRole, I18nText, MemberGroup, PersonRecord } from '$lib/model/types';
import { badgeEntries, badgeTagsOf } from '$lib/forum/badges/public';

export { badgeEntries };

const PAGE = 1000;
const ACCOUNT_ROLES: readonly AccountRole[] = ['member', 'moderator', 'admin'];

type Body = Record<string, unknown>;
const isBody = (v: unknown): v is Body => !!v && typeof v === 'object' && !Array.isArray(v);
const bodyOf = (r: { attributes?: unknown } | { payload?: unknown } | null): Body | null => {
	const direct = (r as { payload?: { body?: unknown } } | null)?.payload?.body;
	const nested = (r as { attributes?: { payload?: { body?: unknown } } } | null)?.attributes
		?.payload?.body;
	const b = direct ?? nested;
	return isBody(b) ? b : null;
};

/** A list of distinct strings (anything else in the stored array is dropped). */
export function stringList(v: unknown): string[] {
	return Array.isArray(v)
		? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))]
		: [];
}

/** Custom role keys: the valid ones, once each, sorted (anything else in the array is dropped). */
export function roleKeyList(v: unknown): string[] {
	return stringList(v)
		.filter((k) => CUSTOM_ROLE_KEY.test(k))
		.sort();
}

/** A stored key list that may be null (applied_custom, pending_custom): missing reads as null. */
const roleKeysOrNull = (v: unknown): string[] | null => (Array.isArray(v) ? roleKeyList(v) : null);

function i18n(v: unknown): I18nText {
	const t = isBody(v) ? v : {};
	return {
		en: typeof t.en === 'string' ? t.en : '',
		ar: typeof t.ar === 'string' ? t.ar : ''
	};
}

/**
 * A stored group. Its role is 'moderator' only when stored exactly so; a missing role (how
 * dmart keeps a null), a null, or anything else, 'admin' included, is no role. Missing custom
 * roles (a group stored before them) are none.
 */
export function parseGroup(key: string, body: unknown): MemberGroup {
	const b = isBody(body) ? body : {};
	return {
		key,
		name: i18n(b.name),
		description: i18n(b.description),
		members: stringList(b.members),
		tags: stringList(b.tags),
		role: b.role === 'moderator' ? 'moderator' : null,
		custom_roles: roleKeyList(b.custom_roles)
	};
}

const accountRole = (v: unknown): AccountRole | null =>
	typeof v === 'string' && (ACCOUNT_ROLES as readonly string[]).includes(v)
		? (v as AccountRole)
		: null;

/**
 * A stored `/people` record, or null when it has no valid own role (treated as missing). A
 * missing or unreadable `applied_role` or `pending_role` (how dmart keeps a null, or a record
 * from before they were kept) is null; so is a missing `pending_custom` (no write under way).
 * Missing `custom_roles` are none, and so is a missing `applied_custom`: dmart 1.7.14 and later
 * leave a stored `[]` out of what they return, and a record from before custom roles were kept
 * counts as one that had applied none (startingCustom). Custom role lists come back sorted.
 */
export function parsePerson(body: unknown): PersonRecord | null {
	if (!isBody(body)) return null;
	const own = accountRole(body.own_role);
	if (!own) return null;
	return {
		own_role: own,
		tags: stringList(body.tags),
		applied_role: accountRole(body.applied_role),
		pending_role: accountRole(body.pending_role),
		custom_roles: roleKeyList(body.custom_roles),
		applied_custom: roleKeyList(body.applied_custom),
		pending_custom: roleKeysOrNull(body.pending_custom)
	};
}

/** The status entry: stale only when stored true; a missing or unreadable `since` is null. */
export function parseStatus(body: unknown): { stale: boolean; since: Date | null } {
	const b = isBody(body) ? body : {};
	const d = typeof b.since === 'string' ? new Date(b.since) : null;
	return { stale: b.stale === true, since: d && !Number.isNaN(d.getTime()) ? d : null };
}

/** Every content entry directly under `subpath`, page by page. */
async function everyEntry(subpath: string): Promise<ResponseRecord[]> {
	const out: ResponseRecord[] = [];
	for (let offset = 0; ; offset += PAGE) {
		const { records } = await query({
			subpath,
			exact_subpath: true,
			filter_types: ['content'],
			retrieve_json_payload: true,
			sort_by: 'shortname',
			sort_type: 'ascending',
			offset,
			limit: PAGE,
			retrieve_total: false
		});
		out.push(...records);
		if (records.length < PAGE) return out;
	}
}

/** Every group, by key order. */
export async function listGroups(): Promise<MemberGroup[]> {
	return (await everyEntry(SUB.groups)).map((r) => parseGroup(r.shortname, bodyOf(r)));
}

/** One group, or null when there is none. */
export async function getGroup(key: string): Promise<MemberGroup | null> {
	const e = await getEntry('content', SUB.groups, key);
	return e ? parseGroup(key, bodyOf(e)) : null;
}

/** One person's admin record, or null when there is none. */
export async function getPerson(user: string): Promise<PersonRecord | null> {
	const e = await getEntry('content', SUB.people, user);
	return e ? parsePerson(bodyOf(e)) : null;
}

/** The `/people` records of `users` that exist (one query per 500 names). */
export async function peopleOf(users: string[]): Promise<Map<string, PersonRecord>> {
	const names = [...new Set(users)];
	const out = new Map<string, PersonRecord>();
	for (let i = 0; i < names.length; i += NAMES_CHUNK) {
		const chunk = names.slice(i, i + NAMES_CHUNK);
		const { records } = await query({
			subpath: SUB.people,
			exact_subpath: true,
			filter_types: ['content'],
			filter_shortnames: chunk,
			retrieve_json_payload: true,
			limit: chunk.length
		});
		for (const r of records) {
			const p = chunk.includes(r.shortname) ? parsePerson(bodyOf(r)) : null;
			if (p) out.set(r.shortname, p);
		}
	}
	return out;
}

/**
 * Every `/people` entry, by user. An entry whose body can't be read maps to null: it still
 * exists (Re-apply must delete it for a gone account) but counts as no record.
 */
export async function allPeople(): Promise<Map<string, PersonRecord | null>> {
	return new Map((await everyEntry(SUB.people)).map((r) => [r.shortname, parsePerson(bodyOf(r))]));
}

/** Every `/badges` entry, by user. */
export async function allBadges(): Promise<Map<string, string[]>> {
	return new Map((await everyEntry(SUB.badges)).map((r) => [r.shortname, badgeTagsOf(r)]));
}

/** The badge bookkeeping's status entry, or null when it was never written. */
export async function readStatus(): Promise<{ stale: boolean; since: Date | null } | null> {
	const e = await getEntry('content', SUB.settings, BADGES_STATUS);
	return e ? parseStatus(bodyOf(e)) : null;
}

/* ------------------------------------------------------------------ single-entry writes */

/** dmart's SHORTNAME_ALREADY_EXIST (400, "entry exists") on a create. */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** dmart's OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404) on an update or delete. */
const isMissing = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

const payload = (schema: string, body: Body) => ({
	payload: { content_type: 'json', schema_shortname: schema, body }
});

/**
 * Creates `<subpath>/<shortname>` with `body`. A create stores nulls as they are, so they are
 * left out instead (no key = null to every reader).
 */
async function createEntry(subpath: string, shortname: string, schema: string, body: Body) {
	const clean = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null));
	await create('content', subpath, shortname, { is_active: true, ...payload(schema, clean) });
}

/**
 * Stores `body` at `<subpath>/<shortname>`: an update when the entry is believed to exist,
 * else a create; when that guess was wrong (another tab), the other one once. Every key of
 * `body` is sent, so arrays and strings replace what is stored, and a null removes the key.
 */
async function put(
	subpath: string,
	shortname: string,
	schema: string,
	body: Body,
	exists: boolean
): Promise<void> {
	const asUpdate = () => update('content', subpath, shortname, payload(schema, body));
	const asCreate = () => createEntry(subpath, shortname, schema, body);
	if (exists) {
		try {
			await asUpdate();
		} catch (e) {
			if (!isMissing(e)) throw e;
			await asCreate();
		}
		return;
	}
	try {
		await asCreate();
	} catch (e) {
		if (!isTaken(e)) throw e;
		await asUpdate();
	}
}

/** Deletes an entry; one that is already gone is a success. */
async function drop(subpath: string, shortname: string): Promise<void> {
	try {
		await remove('content', subpath, shortname);
	} catch (e) {
		if (!isMissing(e)) throw e;
	}
}

/** The body a group is stored as: every key present, names with both languages. */
export function groupBody(g: MemberGroup): Body {
	return {
		name: i18n(g.name),
		description: i18n(g.description),
		members: stringList(g.members),
		tags: stringList(g.tags),
		role: g.role === 'moderator' ? 'moderator' : null,
		custom_roles: roleKeyList(g.custom_roles)
	};
}

/**
 * Saves a group the admin is creating or editing, as `mode` says, and nothing else (ruling R14,
 * as for tags): `create` makes a new entry and refuses a key that is taken
 * (`membertags.err_group_key_taken`), never updating the other group; `edit` updates the stored
 * entry and refuses one that is gone (`membertags.err_group_gone`), never creating it again, so
 * a form left open in another tab can't bring a deleted group back with its members and role.
 */
export async function putGroup(g: MemberGroup, mode: 'create' | 'edit'): Promise<void> {
	const body = groupBody(g);
	if (mode === 'edit') {
		try {
			await update('content', SUB.groups, g.key, payload('member_group', body));
		} catch (e) {
			throw isMissing(e) ? new Error('membertags.err_group_gone') : e;
		}
		return;
	}
	try {
		await createEntry(SUB.groups, g.key, 'member_group', body);
	} catch (e) {
		throw isTaken(e) ? new Error('membertags.err_group_key_taken') : e;
	}
}
export const dropGroup = (key: string) => drop(SUB.groups, key);

/**
 * A cleanup of a stored group (gone members, a deleted tag): update only. A group deleted
 * meanwhile has nothing left to clean, and must never come back (with its members and role).
 */
export async function cleanGroup(g: MemberGroup): Promise<void> {
	try {
		await update('content', SUB.groups, g.key, payload('member_group', groupBody(g)));
	} catch (e) {
		if (!isMissing(e)) throw e;
	}
}

export const putPerson = (user: string, p: PersonRecord, exists: boolean) =>
	put(
		SUB.people,
		user,
		'person',
		{
			own_role: p.own_role,
			tags: stringList(p.tags),
			applied_role: p.applied_role,
			pending_role: p.pending_role,
			custom_roles: roleKeyList(p.custom_roles),
			applied_custom: roleKeysOrNull(p.applied_custom),
			pending_custom: roleKeysOrNull(p.pending_custom)
		},
		exists
	);
export const dropPerson = (user: string) => drop(SUB.people, user);

export const putBadge = (user: string, tags: string[], exists: boolean) =>
	put(SUB.badges, user, 'badge', { tags }, exists);
export const dropBadge = (user: string) => drop(SUB.badges, user);

export const putStatus = (s: { stale: boolean; since: string | null }, exists: boolean) =>
	put(SUB.settings, BADGES_STATUS, 'badges_status', s, exists);
