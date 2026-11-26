// Warnings and suspensions (2026-12-03 round, feature 7; moderation probe §1–4, §7).
// - Warn (staff: built-in moderators and admins): the member gets a moderation notification with
//   the reason, and the log an entry.
// - Suspend (admins only: dmart lets nothing but the forum admin role change an account's roles):
//   the account's forum roles (the ladder, the forum's custom roles, the trusted role) are swapped
//   for `<space>_suspended`, which keeps reading, read marks, follows, saved posts, mutes, the
//   inbox and the presence heartbeat, and no write. The roles it took off are kept, first, in the
//   admin-only record /standing/<user>/suspension with the end and the reason (the member reads
//   its own: its banner). dmart applies a role change on the next request.
// - Lift (admins only), early or once the end has passed: the roles come back (forum roles only,
//   never anything else the record might name), then the record goes. Member tags bookkeeping
//   leaves a suspended account alone; the admin users page recalculates a lifted one (a group
//   change made meanwhile), elsewhere the next Re-apply or role change does. dmart has no timer, so
//   an expired suspension is lifted by an admin's browser: on its next page load (throttled) and
//   whenever an admin opens the users page.
import { getConfig } from '$lib/config';
import { DmartError, create, getEntry, query, remove, update } from '$lib/dmart/client';
import { CUSTOM_ROLE_KEY, customRoleKeyOf } from '$lib/model/customRoles';
import {
	SUB,
	SUSPENSION,
	SUSPENSIONS_READY,
	isShortname,
	profilePath,
	standingPath
} from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { PostRef } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { NOT_FOUND, RECORD_MISSING, accountOf, manageable } from './accounts';
import { logAction } from './modlog';
import { notifyMember } from './notifications';
import { memberTagsState, type MemberTagsState } from './upgrade';

const MGMT = { space: 'management' } as const;
const USERS = '/users';
const LADDER = ['member', 'moderator', 'admin'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Suspensions the expiry sweep reads at once (live suspensions are few). */
const SWEEP_PAGE = 100;
/** An admin's browser sweeps expired suspensions at most this often (per browser). */
export const SWEEP_EVERY_MS = 5 * 60_000;
const SWEEP_KEY = 'montada.suspensions.sweep';
export const REASON_MAX = 1000;

export interface Suspension {
	user: string;
	/** When it ends (epoch ms). */
	until: number;
	reason: string;
	/** The roles the suspension took off, to restore. */
	roles: string[];
	since: number;
}

export type Duration = 1 | 3 | 7 | 30;
export const DURATIONS: readonly Duration[] = [1, 3, 7, 30];

const space = () => getConfig().space;
const suspendedRole = (s: string) => `${s}_suspended`;
const trustedRole = (s: string) => `${s}_trusted`;

/** Whether `roles` hold the space's suspended role. */
export function isSuspendedRoles(roles: readonly string[], s: string): boolean {
	return roles.includes(suspendedRole(s));
}

/** The forum roles a suspension takes off (pure): the ladder, the forum's custom roles, trusted. */
function forumRole(r: string, s: string): boolean {
	return (
		LADDER.some((l) => r === `${s}_${l}`) || r === trustedRole(s) || customRoleKeyOf(r, s) !== null
	);
}

/**
 * The account's roles once suspended (pure): every forum role off (`removed`, in the order held),
 * the suspended role on, every other role kept.
 */
export function suspendedRoles(
	current: readonly string[],
	s: string
): { removed: string[]; next: string[] } {
	const removed = current.filter((r) => forumRole(r, s));
	const kept = current.filter((r) => !forumRole(r, s) && r !== suspendedRole(s));
	return { removed, next: [...new Set([...kept, suspendedRole(s)])] };
}

/**
 * The account's roles once the suspension is lifted (pure): the suspended role off, and back on
 * the stored roles that are forum roles (the ladder, the trusted role, a custom role the forum
 * defines: `known`), never anything else a record might name; the member role in any case.
 */
export function restoredRoles(
	current: readonly string[],
	stored: readonly string[],
	s: string,
	known: readonly string[]
): string[] {
	const ok = (r: string) => {
		if (LADDER.some((l) => r === `${s}_${l}`) || r === trustedRole(s)) return true;
		const key = customRoleKeyOf(r, s);
		return key !== null && CUSTOM_ROLE_KEY.test(key) && known.includes(key);
	};
	const back = stored.filter(ok);
	return [
		...new Set([
			...current.filter((r) => r !== suspendedRole(s)),
			...rolesForForumRole(s, 'member'),
			...back
		])
	];
}

/**
 * When a suspension chosen now ends (pure): `days` days from `now`, or the end of the picked day
 * (`YYYY-MM-DD`, the next midnight in the admin's own time zone). Null for a day not in the future.
 */
export function untilFrom(choice: Duration | string, now: Date = new Date()): number | null {
	if (typeof choice === 'number') return now.getTime() + choice * DAY_MS;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(choice);
	if (!m) return null;
	const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
	return end.getTime() > now.getTime() ? end.getTime() : null;
}

type Stored = Record<string, unknown>;

function parseSuspension(user: string, body: unknown): Suspension | null {
	const b = (body ?? {}) as Stored;
	if (typeof b.until !== 'number') return null;
	return {
		user,
		until: b.until,
		reason: typeof b.reason === 'string' ? b.reason : '',
		roles: Array.isArray(b.roles) ? b.roles.filter((r): r is string => typeof r === 'string') : [],
		since: typeof b.since === 'number' ? b.since : 0
	};
}

/** `user`'s suspension record, or null (none, or the caller may not read it). */
export async function getSuspension(user: string): Promise<Suspension | null> {
	if (!isShortname(user)) return null;
	const e = (await getEntry('content', standingPath(user), SUSPENSION)) as {
		payload?: { body?: unknown };
	} | null;
	return e ? parseSuspension(user, e.payload?.body) : null;
}

/** getSuspension through the shared cache (tagged with the member's /standing folder). */
export function cachedSuspension(user: string): Cached<Suspension | null> {
	return cached(`suspension:${user}`, [standingPath(user)], () => getSuspension(user));
}

/** Every suspension record, soonest end first, as staff read them (page by page). */
export async function listSuspensions(): Promise<Suspension[]> {
	const out: Suspension[] = [];
	for (let offset = 0; ; offset += SWEEP_PAGE) {
		const { records } = await query({
			type: 'search',
			subpath: SUB.standing,
			filter_types: ['content'],
			filter_schema_names: ['suspension'],
			filter_shortnames: [SUSPENSION],
			sort_by: 'payload.body.until',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			offset,
			limit: SWEEP_PAGE
		});
		for (const r of records) {
			const user = r.subpath.replace(/^\/+/, '').split('/')[1] ?? '';
			const a = (r.attributes ?? {}) as { payload?: { body?: unknown } };
			const s = isShortname(user) ? parseSuspension(user, a.payload?.body) : null;
			if (s) out.push(s);
		}
		if (records.length < SWEEP_PAGE) return out;
	}
}

const missing = (user: string) =>
	new DmartError(
		`${user} is suspended, but its suspension record is gone`,
		409,
		RECORD_MISSING,
		null
	);

function clean(reason: string): string {
	const r = reason.trim().slice(0, REASON_MAX);
	if (!r) throw new Error('suspensions.reason_required');
	return r;
}

/**
 * Warns `user` (staff): a moderation notification with the reason (about `post` when given), and
 * a log entry. `post` is the post the warning is about, with its title for the log.
 */
export async function warnMember(
	user: string,
	reason: string,
	post?: { ref: PostRef; title: string } | null
): Promise<void> {
	if (!isShortname(user)) throw new DmartError(`user ${user} not found`, 404, NOT_FOUND, 404);
	const why = clean(reason);
	// the log first: a notice that fails never makes the warning look undone
	await logAction({
		action: 'warn',
		member: user,
		target: post?.ref ?? null,
		title: post?.title ?? '',
		reason: why
	});
	await notifyMember(user, 'warned', {
		target: post?.ref ?? { subpath: profilePath(user), shortname: 'profile' },
		excerpt: why
	});
}

async function putRecord(user: string, body: Stored): Promise<void> {
	const attrs = {
		is_active: true,
		payload: { content_type: 'json', schema_shortname: 'suspension', body }
	};
	const there = await getEntry('content', standingPath(user), SUSPENSION);
	if (there) await update('content', standingPath(user), SUSPENSION, attrs);
	else await create('content', standingPath(user), SUSPENSION, attrs);
	invalidate(standingPath(user));
}

/**
 * Suspends `user` until `until` (admins). Refused without writing for the caller's own account,
 * an account outside the forum or holding roles from outside it (`known`: every custom role
 * definition's key). The record (with the roles taken off) is written before the roles change;
 * when the role write fails, the record is taken back. An account already suspended gets its end
 * and reason changed, its roles left as they are; one whose record is gone is refused
 * (RECORD_MISSING: its roles are to be set on the users page).
 */
export async function suspendMember(
	user: string,
	until: number,
	reason: string,
	known: readonly string[],
	post?: { ref: PostRef; title: string } | null
): Promise<void> {
	const why = clean(reason);
	if (!(until > Date.now())) throw new Error('suspensions.until_invalid');
	const s = space();
	const { roles } = await manageable(user, known);
	const already = isSuspendedRoles(roles, s);
	if (already) {
		const now = await getSuspension(user);
		if (!now) throw missing(user);
		await putRecord(user, { until, reason: why, roles: now.roles, since: now.since || Date.now() });
	} else {
		const { removed, next } = suspendedRoles(roles, s);
		await putRecord(user, { until, reason: why, roles: removed, since: Date.now() });
		try {
			await update('user', USERS, user, { roles: next }, MGMT);
		} catch (e) {
			// not suspended after all: no record may say it is. But the write may have landed with
			// only its answer lost: the record goes only when the account, read again, isn't
			// suspended (unreadable: it stays; a record with no suspension behind it is harmless,
			// while roles with no record lose what a lift gives back)
			const nowRoles = await accountOf(user).catch(() => null);
			if (nowRoles && !isSuspendedRoles(nowRoles.roles, s)) {
				try {
					await remove('content', standingPath(user), SUSPENSION);
				} catch (err) {
					console.warn('montada: could not take back the suspension record', err);
				}
			}
			invalidate(standingPath(user));
			throw e;
		}
	}
	await logAction({
		action: 'suspend',
		member: user,
		target: post?.ref ?? null,
		title: post?.title ?? '',
		reason: why,
		detail: { until, ...(already ? { changed: true } : {}) }
	});
	await notifyMember(user, 'suspended', {
		target: post?.ref ?? { subpath: profilePath(user), shortname: 'profile' },
		excerpt: why,
		until
	});
}

/**
 * Lifts `user`'s suspension (admins): the forum roles the record names come back (restoredRoles),
 * then the record goes. `expired`: lifted because its end has passed (at `now`, default the
 * clock), which the record read here must still say: one extended meanwhile stays (false).
 * Refused as suspendMember, and when the account is suspended but its record is gone
 * (RECORD_MISSING: nothing says which roles to give back). Returns whether it lifted.
 */
export async function liftSuspension(
	user: string,
	known: readonly string[],
	o: { expired?: boolean; now?: number } = {}
): Promise<boolean> {
	const s = space();
	const { roles } = await manageable(user, known);
	const rec = await getSuspension(user);
	if (o.expired && (!rec || rec.until > (o.now ?? Date.now()))) return false;
	const suspended = isSuspendedRoles(roles, s);
	if (suspended && !rec) throw missing(user);
	if (suspended && rec)
		await update('user', USERS, user, { roles: restoredRoles(roles, rec.roles, s, known) }, MGMT);
	if (rec) {
		await remove('content', standingPath(user), SUSPENSION);
		invalidate(standingPath(user));
	}
	await logAction({
		action: 'unsuspend',
		member: user,
		detail: o.expired ? { expired: true } : {}
	});
	await notifyMember(user, 'unsuspended', {
		target: { subpath: profilePath(user), shortname: 'profile' },
		excerpt: ''
	});
	return true;
}

/**
 * Lifts every suspension whose end has passed (admins); returns those it lifted. One that fails
 * is logged and left for the next sweep.
 */
export async function sweepExpired(
	known: readonly string[],
	now: Date = new Date()
): Promise<string[]> {
	const due = (await listSuspensions()).filter((x) => x.until <= now.getTime());
	const done: string[] = [];
	for (const x of due) {
		try {
			// read again first: another admin's tab may have lifted (or changed) it meanwhile
			const now2 = await getSuspension(x.user);
			if (!now2 || now2.until > now.getTime()) continue;
			// and the lift reads it once more, right before its writes
			if (await liftSuspension(x.user, known, { expired: true, now: now.getTime() }))
				done.push(x.user);
		} catch (e) {
			console.warn(`montada: could not lift the expired suspension of ${x.user}`, e);
		}
	}
	return done;
}

/** sweepExpired at most once per SWEEP_EVERY_MS in this browser; never rejects. */
export async function maybeSweep(known: readonly string[], now: Date = new Date()): Promise<void> {
	try {
		const last = Number(localStorage.getItem(SWEEP_KEY) ?? 0);
		if (now.getTime() - last < SWEEP_EVERY_MS) return;
		localStorage.setItem(SWEEP_KEY, String(now.getTime()));
	} catch {
		// no storage: sweep (the list read is cheap)
	}
	try {
		if ((await probeSuspensions()) !== 'ready') return;
		await sweepExpired(known, now);
	} catch (e) {
		console.warn('montada: the suspensions sweep failed', e);
	}
}

/** Whether "Update forum" has added suspensions: one read of their marker (as probeModLog). */
export async function probeSuspensions(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, SUSPENSIONS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeSuspensions through the shared cache (tagged with /settings, where the marker is). */
export function cachedSuspensionsState(): Cached<MemberTagsState> {
	return cached('suspensions:state', [SUB.settings], probeSuspensions);
}
