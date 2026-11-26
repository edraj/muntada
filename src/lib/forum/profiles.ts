import { create, getEntry, patch, query, upload } from '$lib/dmart/client';
import type { ResponseEntry, ResponseRecord } from '$lib/dmart/client';
import { parseDmartDate, toProfile } from '$lib/model/mappers';
import { isShortname, profilePath, SUB } from '$lib/model/paths';
import type { Profile } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { mediaFile, mediaFileUrl } from './attachments';

/** A profile is content `/profiles/<user>/profile`; the avatar is its media attachment `avatar`. */
export const PROFILE_SHORTNAME = 'profile';
export const AVATAR_SHORTNAME = 'avatar';
/** The longest signature (the profile schema's maxLength). */
export const SIGNATURE_MAX = 300;

/** How long a memoized profile is used: other people's edits reach an open tab within this. */
export const PROFILE_TTL_MS = 5 * 60_000;
/** Users the memo holds at most; past this the oldest are dropped. */
export const PROFILE_MEMO_MAX = 2000;
/** Users per primeProfiles query. */
const PRIME_CHUNK = 100;

/** What one read of a profile entry gives: the profile and when the entry was created. */
interface Known {
	profile: Profile;
	/** Undefined only for a profile this tab created without dmart answering its date. */
	since: Date | null | undefined;
}

interface Slot {
	/** When the read started (Date.now()); past PROFILE_TTL_MS the slot is read again. */
	at: number;
	known: Promise<Known | null>;
	/** Part of a primeProfiles batch: when it fails, the user is read on their own. */
	primed: boolean;
}

/** Per user, oldest first (a Map keeps insertion order; a new read moves the user last). */
const memo = new Map<string, Slot>();

/** The user's slot while it is fresh; an expired one is dropped. */
function fresh(user: string): Slot | undefined {
	const slot = memo.get(user);
	if (slot && Date.now() - slot.at >= PROFILE_TTL_MS) {
		memo.delete(user);
		return undefined;
	}
	return slot;
}

function remember(user: string, known: Promise<Known | null>, primed = false): Slot {
	const slot: Slot = { at: Date.now(), known, primed };
	memo.delete(user);
	memo.set(user, slot);
	while (memo.size > PROFILE_MEMO_MAX) memo.delete(memo.keys().next().value as string);
	return slot;
}

/** Drops the user's slot unless a newer read replaced it. */
function drop(user: string, slot: Slot): void {
	if (memo.get(user) === slot) memo.delete(user);
}

/** A dmart date (`created_at` of an entry, or of a query record's attributes), else null. */
function createdAt(at: unknown): Date | null {
	return typeof at === 'string' && at ? parseDmartDate(at) : null;
}

/**
 * dmart's entry route returns a *bare* meta object: no `subpath`, no `attributes` wrapper
 * (payload, owner and dates at the top level). The mappers take a query ResponseRecord, so the
 * record is rebuilt around the entry at the path we asked for.
 */
function fromEntry(user: string, e: ResponseEntry): Profile {
	const rec = {
		resource_type: 'content',
		uuid: e.uuid,
		shortname: e.shortname ?? PROFILE_SHORTNAME,
		subpath: profilePath(user),
		attributes: e
	} as unknown as ResponseRecord;
	// The avatar comes from the attachment, never from body.avatar.
	return { ...toProfile(rec), shortname: user, avatar: mediaFile(e, AVATAR_SHORTNAME) };
}

/**
 * The memoized read of a user's profile entry, or a new GET. A primed slot whose batch failed is
 * dropped and the user read on their own, so a caller that waited on the batch still gets it.
 */
function known(user: string): Promise<Known | null> {
	const slot = fresh(user);
	if (slot) {
		if (!slot.primed) return slot.known;
		return slot.known.catch(() => {
			drop(user, slot);
			return known(user);
		});
	}
	const p = getEntry('content', profilePath(user), PROFILE_SHORTNAME, { attachments: true }).then(
		(e): Known | null =>
			e ? { profile: fromEntry(user, e), since: createdAt(e.created_at) } : null
	);
	const mine = remember(user, p);
	p.catch(() => drop(user, mine));
	return p;
}

/**
 * A user's forum profile, memoized per user for PROFILE_TTL_MS (null when they have none). A page
 * that knows whom it shows reads them all at once first (primeProfiles).
 */
export async function getProfile(user: string): Promise<Profile | null> {
	return (await known(user))?.profile ?? null;
}

/**
 * When the user's forum profile was created (their first sign-in; the join date), or null
 * without one. It comes with the memoized profile, so it costs no read of its own.
 */
export async function profileSince(user: string): Promise<Date | null> {
	const k = await known(user);
	if (!k) return null;
	if (k.since === undefined) {
		const e = await getEntry('content', profilePath(user), PROFILE_SHORTNAME);
		k.since = createdAt(e?.created_at);
	}
	return k.since;
}

/** The profile entries of `users` (at most PRIME_CHUNK), by user, from one query. */
async function readProfiles(users: string[]): Promise<Map<string, Known>> {
	const { records } = await query({
		type: 'search',
		subpath: SUB.profiles,
		filter_types: ['content'],
		filter_schema_names: ['profile'],
		search: `@subpath:${users.map(profilePath).join('|')}`,
		retrieve_json_payload: true,
		retrieve_attachments: true,
		limit: users.length
	});
	const out = new Map<string, Known>();
	for (const r of records) {
		if (r.shortname !== PROFILE_SHORTNAME) continue;
		// The avatar comes from the attachment, never from body.avatar (as in fromEntry).
		const profile = {
			...toProfile(r),
			avatar: mediaFile(r as unknown as ResponseEntry, AVATAR_SHORTNAME)
		};
		if (!users.includes(profile.shortname)) continue;
		const at = (r.attributes as { created_at?: unknown } | undefined)?.created_at;
		out.set(profile.shortname, { profile, since: createdAt(at) });
	}
	return out;
}

/**
 * Reads the profiles of the listed users that aren't memoized (or have expired) with one query
 * per PRIME_CHUNK users, instead of one GET each: a page calls it with the users it is about to
 * show. Each user's slot is set before the query is sent, so their getProfile (cachedProfile,
 * profileSince) shares it; a user the query does not return has no profile. Never rejects: a
 * failed batch is logged and its users are read on their own when asked.
 */
export async function primeProfiles(users: string[]): Promise<void> {
	const due = [...new Set(users)].filter((u) => isShortname(u) && !fresh(u));
	const batches: Promise<void>[] = [];
	for (let i = 0; i < due.length; i += PRIME_CHUNK) {
		const chunk = due.slice(i, i + PRIME_CHUNK);
		const batch = readProfiles(chunk);
		for (const u of chunk) {
			const p = batch.then((m) => m.get(u) ?? null);
			const slot = remember(u, p, true);
			p.catch(() => drop(u, slot));
		}
		batches.push(
			batch.then(
				() => undefined,
				(e) => console.warn('montada: could not read the profiles', e)
			)
		);
	}
	await Promise.all(batches);
}

/**
 * Reactive profile through the shared cache (key `profile:<user>`, tag `/profiles/<user>`),
 * so live profile edits refresh every avatar and name on screen.
 */
export function cachedProfile(user: string): Cached<Profile | null> {
	return cached(`profile:${user}`, [profilePath(user)], () => getProfile(user));
}

/** Drops memoized profiles (one user, or all) so the next getProfile refetches. */
export function forgetProfile(user?: string): void {
	if (user === undefined) memo.clear();
	else memo.delete(user);
}

/** Returns the signed-in user's profile, creating it on first sign-in. */
export async function ensureOwnProfile(user: string, displayname: string): Promise<Profile> {
	const existing = await getProfile(user);
	if (existing) return existing;
	const body = { displayname: displayname || user, bio: '', locale: null, signature: '' };
	let rec: ResponseRecord | undefined;
	try {
		rec = await create('content', profilePath(user), PROFILE_SHORTNAME, {
			is_active: true,
			payload: { content_type: 'json', schema_shortname: 'profile', body }
		});
	} catch (e) {
		// Created meanwhile (another tab)? Then it exists now.
		forgetProfile(user);
		const again = await getProfile(user);
		if (again) return again;
		throw e;
	}
	const p: Profile = { shortname: user, ...body, avatar: null, show_online: true };
	// Without the date in dmart's answer, profileSince reads it from the entry once.
	const at = (rec?.attributes as { created_at?: unknown } | undefined)?.created_at;
	remember(user, Promise.resolve({ profile: p, since: createdAt(at) ?? undefined }));
	return p;
}

/**
 * Patches only the given fields of the signed-in user's profile. `revive`: the profile was wiped
 * for a delete that did not happen (deleteAccount.ts), so it is marked active again.
 */
export async function updateOwnProfile(
	user: string,
	changes: Partial<Pick<Profile, 'displayname' | 'bio' | 'locale' | 'show_online' | 'signature'>>,
	o: { revive?: boolean } = {}
): Promise<void> {
	await patch('content', profilePath(user), PROFILE_SHORTNAME, {
		...(o.revive ? { is_active: true } : {}),
		payload: { body: changes }
	});
	forgetProfile(user);
	invalidate(profilePath(user));
}

/** Uploads (or replaces in place) the `avatar` media attachment of the user's profile. */
export async function setOwnAvatar(user: string, file: File): Promise<void> {
	await upload('media', `${profilePath(user)}/${PROFILE_SHORTNAME}`, AVATAR_SHORTNAME, file, {
		is_active: true
	});
	forgetProfile(user);
	invalidate(profilePath(user));
}

/** Image URL of the profile's avatar attachment, or null (render initials). */
export function avatarUrl(p: Profile): string | null {
	return p.avatar ? mediaFileUrl(profilePath(p.shortname), PROFILE_SHORTNAME, p.avatar) : null;
}
