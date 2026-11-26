// Member tags bookkeeping (spec "Rules"): after an admin changes a group, a tag or a person, this
// recalculates the people affected: their /people record, their account roles (the ladder and
// the custom roles, in one write through the Users page's role path) and their public /badges
// entry. It runs in the admin's browser, a few people at a time, one run at a time per tab. A
// write that fails leaves that person out of date: the run lists them and flags
// /settings/badges_status stale until a full Re-apply succeeds.
import { badgeTags, effectiveCustom, effectiveRole, liveRoleKeys } from '$lib/forum/badges/rules';
import { BADGES_STATUS, SUB } from '$lib/model/paths';
import type {
	AccountRole,
	CustomRole,
	MemberGroup,
	MemberTag,
	PersonRecord
} from '$lib/model/types';
import { invalidate, invalidateEveryTab } from '$lib/state/cache.svelte';
import { session } from '$lib/state/session.svelte';
import {
	allBadges,
	allPeople,
	badgeEntries,
	dropBadge,
	dropPerson,
	listGroups,
	peopleOf,
	cleanGroup,
	putBadge,
	putPerson,
	putStatus,
	readStatus
} from './badgeData';
import { pool } from './pool';
import { currentSettings } from './settingsAdmin';
import {
	customRoleHolders,
	forumAccounts,
	manageBlock,
	setForumRoles,
	staffShortnames,
	type ForumUser
} from './users';

export interface Progress {
	onProgress?: (done: number, total: number) => void;
}

/** Applied to a person's record (the stored one, or the first one) before anything else. */
export type PersonChange = (p: PersonRecord) => PersonRecord;

/** A group as it was before the change a run follows (null: it did not exist yet). */
export interface GroupBefore {
	key: string;
	group: MemberGroup | null;
}

export interface RecalcOptions extends Progress {
	/**
	 * An admin's explicit change to each person's record (setOwnRole, setDirectTags,
	 * setDirectCustomRoles).
	 */
	change?: PersonChange;
	/**
	 * The group this run follows a change of, as it was before. A person without a /people
	 * record takes their own role from the groups they were in before it (initialOwnRole), so a
	 * real moderator just added to a Moderator group is not recorded as a member (final review
	 * M-1).
	 */
	before?: GroupBefore;
}

/** Recalculates `users`; only for use inside `exclusive` (it does not queue). */
export type Recalc = (users: string[], o?: RecalcOptions) => Promise<{ failed: string[] }>;

/** People recalculated at once. */
const IN_FLIGHT = 4;

/* ------------------------------------------------------------------ one run at a time */

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` once every run started before it in this tab has finished, handing it the
 * unqueued recalc. Everything that writes groups, people or badges goes through here, so two
 * runs never interleave. Calling the queued `recalc` (or `exclusive`) inside `fn` would wait
 * for itself: use the `recalc` argument.
 */
export function exclusive<T>(fn: (recalc: Recalc) => Promise<T>): Promise<T> {
	const run = queue.then(() => fn(recalcNow));
	queue = run.catch(() => undefined);
	return run;
}

/* ------------------------------------------------------------------ status */

/** The status entry (`{ stale, since }`), or null when no run ever wrote one. */
export async function fetchBadgesStatus(): Promise<{ stale: boolean; since: Date | null } | null> {
	return readStatus();
}

/** The status entry's cache tag: what its readers (the dashboard tile) are cached under. */
export const STATUS_TAG = `${SUB.settings}/${BADGES_STATUS}`;

/** Flags the bookkeeping out of date; a flag already set keeps its first `since`. */
export async function markStale(): Promise<void> {
	const now = await readStatus();
	if (now?.stale) return;
	await putStatus({ stale: true, since: new Date().toISOString() }, now !== null);
	invalidate(STATUS_TAG);
}

/** Clears the flag (after a full Re-apply with no failure). */
export async function clearStale(): Promise<void> {
	const now = await readStatus();
	await putStatus({ stale: false, since: null }, now !== null);
	invalidate(STATUS_TAG);
}

/** markStale for a run that already failed: a failure here must not hide the run's list. */
async function flagStale(): Promise<void> {
	try {
		await markStale();
	} catch (e) {
		console.error('montada: could not flag member tags as out of date', e);
	}
}

/* ------------------------------------------------------------------ recalculation */

interface Ctx {
	order: MemberTag[];
	/** The custom role definitions, and every one's key (retired included). */
	defs: CustomRole[];
	known: string[];
	groups: MemberGroup[];
	/** The groups as they were before the change this run follows (default: `groups`). */
	before: MemberGroup[];
	accounts: Map<string, ForumUser>;
	people: Map<string, PersonRecord>;
	badges: Map<string, string[]>;
	me: string | null;
	change?: PersonChange;
}

/** `now` with the group of `b` as it was before (left out when it did not exist). */
export function groupsBefore(now: MemberGroup[], b: GroupBefore | undefined): MemberGroup[] {
	if (!b) return now;
	return [...now.filter((g) => g.key !== b.key), ...(b.group ? [b.group] : [])];
}

const sameList = (a: readonly string[], b: readonly string[]) =>
	a.length === b.length && a.every((x, i) => x === b[i]);
/** Two key lists that may be null (applied_custom, pending_custom). */
const sameKeys = (a: readonly string[] | null, b: readonly string[] | null) =>
	a === null || b === null ? a === b : sameList(a, b);
const samePerson = (a: PersonRecord, b: PersonRecord) =>
	a.own_role === b.own_role &&
	a.applied_role === b.applied_role &&
	a.pending_role === b.pending_role &&
	sameList(a.tags, b.tags) &&
	sameList(a.custom_roles, b.custom_roles) &&
	sameKeys(a.applied_custom, b.applied_custom) &&
	sameKeys(a.pending_custom, b.pending_custom);
const sortedKeys = (keys: readonly string[]) => [...new Set(keys)].sort();

/**
 * The own role of a person who has no record yet: the role their account holds, except that a
 * moderator one of their groups could have made so starts as a member (least privilege; the
 * Users page shows "Moderator through <group>" and an admin can set it).
 */
export function initialOwnRole(account: AccountRole, groups: MemberGroup[]): AccountRole {
	return account === 'moderator' && groups.some((g) => g.role === 'moderator') ? 'member' : account;
}

/**
 * The record a recalculation starts from (rulings R9, R11, R12). `applied_role` is the account
 * role the bookkeeping last wrote or saw; `pending_role` the role a write of its own was putting
 * on the account, recorded before that write. Without a record, the own role comes from the
 * account and the groups the person was in `before` the change being recalculated (default:
 * `groups`, their groups now).
 * - The account holds `pending_role`: that write landed (only its record of it did not). The
 *   role is the applied one, never an outside change.
 * - The account holds another role than `applied_role`, one the bookkeeping would not have
 *   written (not the effective role of the stored own role and the person's groups): someone
 *   changed it outside Montada (dmart's own admin). That role becomes the own role, so the
 *   change is kept instead of reverted.
 * - The account still holds `applied_role`: any gap to the effective role is a change still to
 *   apply (an earlier write failed).
 * A record without `applied_role` (older, or new) keeps the own role it has.
 */
export function startingRecord(
	stored: PersonRecord | null,
	account: AccountRole,
	groups: MemberGroup[],
	before: MemberGroup[] = groups
): PersonRecord {
	if (!stored)
		return {
			own_role: initialOwnRole(account, before),
			tags: [],
			applied_role: account,
			pending_role: null,
			// the custom roles' half is startingCustom's
			custom_roles: [],
			applied_custom: null,
			pending_custom: null
		};
	if (stored.pending_role !== null && account === stored.pending_role)
		return { ...stored, applied_role: account, pending_role: null };
	const explained = effectiveRole(
		stored.own_role,
		groups.map((g) => g.role)
	);
	if (stored.applied_role !== null && account !== stored.applied_role && account !== explained)
		return { ...stored, own_role: account };
	return stored;
}

/**
 * The custom roles' half of the record a recalculation starts from: `p` is startingRecord's
 * result, `stored` the stored record, `held` the account's custom roles that have a definition.
 * The lists mean what the role's fields do: `applied_custom` is what the bookkeeping last wrote
 * or saw on the account, `pending_custom` what a write of its own was putting on it.
 * - No record: the live roles no group gave the person `before` the change being recalculated
 *   (default: `groups`, their groups now) become direct roles (as initialOwnRole: a role a group
 *   could explain is not kept by itself), and `applied_custom` is `held`.
 * - `held` is `pending_custom`: that write landed (only its record of it did not). Never an
 *   outside change.
 * - `held` is neither `applied_custom` nor what the record's direct roles and the groups give
 *   (effectiveCustom): someone changed it outside Montada. Live additions no group gives become
 *   direct roles; direct roles that were removed are dropped; a group's come back through the
 *   group (leaving it is how to lose them). A record from before custom roles were kept (no
 *   `applied_custom`) counts as one that had applied none.
 * - Otherwise any gap to the effective roles is a change still to apply (an earlier write
 *   failed), and `p` comes back as it is.
 */
export function startingCustom(
	p: PersonRecord,
	stored: PersonRecord | null,
	held: readonly string[],
	groups: readonly MemberGroup[],
	defs: readonly CustomRole[],
	before: readonly MemberGroup[] = groups
): PersonRecord {
	const has = sortedKeys(held);
	const live = new Set(liveRoleKeys(defs));
	/** The live roles among `keys` that none of `from` gives. */
	const unexplained = (keys: readonly string[], from: readonly MemberGroup[]) => {
		const given = new Set(from.flatMap((g) => g.custom_roles));
		return keys.filter((k) => live.has(k) && !given.has(k));
	};
	if (!stored)
		return {
			...p,
			custom_roles: unexplained(has, before),
			applied_custom: has,
			pending_custom: null
		};
	if (stored.pending_custom !== null && sameList(has, stored.pending_custom))
		return { ...p, applied_custom: has, pending_custom: null };
	const applied = stored.applied_custom ?? [];
	const explained = effectiveCustom(
		stored.custom_roles,
		groups.map((g) => g.custom_roles),
		defs
	);
	const outside =
		(stored.applied_custom === null || !sameList(has, applied)) && !sameList(has, explained);
	if (!outside) return p;
	const added = unexplained(
		has.filter((k) => !applied.includes(k)),
		groups
	);
	const removed = new Set(applied.filter((k) => !has.includes(k)));
	return {
		...p,
		custom_roles: sortedKeys([...p.custom_roles.filter((k) => !removed.has(k)), ...added])
	};
}

/**
 * Recalculates one person. A failed /people write stops there (nothing else is written); a
 * failed role write (or its record) still writes /badges, with the role the account really
 * holds, then throws.
 */
async function recalcOne(user: string, c: Ctx): Promise<void> {
	const account = c.accounts.get(user);
	// Not visible (gone, or outside the forum): nothing here applies to it. Re-apply cleans up.
	if (!account || account.role === 'anonymous') return;
	// Suspended: its roles are the suspension's until it is lifted (lifting recalculates it).
	if (account.suspended) return;
	const accountRole: AccountRole = account.role;
	const mine = c.groups.filter((g) => g.members.includes(user));
	const earlier = c.before.filter((g) => g.members.includes(user));
	const stored = c.people.get(user) ?? null;
	// The account's custom roles with a definition. One without makes the account foreign
	// (manageBlock), so it is never written.
	const held = account.custom.filter((k) => c.known.includes(k));

	// 1. The /people record, before any role changes (it remembers the role and the custom roles
	//    without groups). An admin's explicit change (setOwnRole, setDirectTags,
	//    setDirectCustomRoles) applies on top of what changed outside Montada.
	const start = startingCustom(
		startingRecord(stored, accountRole, mine, earlier),
		stored,
		held,
		mine,
		c.defs,
		earlier
	);
	const person = c.change ? c.change(start) : start;
	const want = effectiveRole(
		person.own_role,
		mine.map((g) => g.role)
	);
	const wantCustom = effectiveCustom(
		person.custom_roles,
		mine.map((g) => g.custom_roles),
		c.defs
	);
	const roleChanges = want !== accountRole;
	const customChanges = !sameList(wantCustom, held);
	// One account write for both halves, never for the caller's own account or one holding
	// foreign roles.
	const write = (roleChanges || customChanges) && manageBlock(account, c.me, c.known) === null;
	// For each half: without a write of it the account keeps what it has, which is then the
	// applied one. With one, the applied value stays as it was until the write has landed, and the
	// pending one names what is on its way, so a write that lands without its record is never
	// taken for an outside change.
	const before: PersonRecord = {
		...person,
		...(write && roleChanges
			? { pending_role: want }
			: { applied_role: accountRole, pending_role: null }),
		...(write && customChanges
			? { pending_custom: wantCustom }
			: { applied_custom: [...held], pending_custom: null })
	};
	if (!stored || !samePerson(stored, before)) await putPerson(user, before, stored !== null);

	// 2. The account roles, then the record of them. When the write fails, the applied values
	//    stay as they were, so the next run retries the change.
	let real = accountRole;
	let failure: unknown = null;
	if (write) {
		try {
			await setForumRoles(user, want, wantCustom, c.known);
			real = want;
			await putPerson(
				user,
				{
					...before,
					applied_role: want,
					pending_role: null,
					applied_custom: wantCustom,
					pending_custom: null
				},
				true
			);
		} catch (e) {
			failure = e;
		}
	}

	// 3. The public tag list, with the role tag of the role the account really holds now (after
	//    a failed role write too: the person shows the role they hold).
	const tags = badgeTags({
		accountRole: real,
		direct: person.tags,
		groupTags: mine.map((g) => g.tags),
		order: c.order
	});
	const had = c.badges.get(user);
	if (tags.length === 0) {
		if (had) await dropBadge(user);
	} else if (!had || !sameList(had, tags)) {
		await putBadge(user, tags, had !== undefined);
	}
	if (failure) throw failure;
}

const recalcNow: Recalc = async (users, o) => {
	const list = [...new Set(users.filter((u) => typeof u === 'string' && u !== ''))];
	const total = list.length;
	o?.onProgress?.(0, total);
	if (total === 0) return { failed: [] };

	let ctx: Ctx;
	try {
		const [settings, groups, accounts, people, badges] = await Promise.all([
			currentSettings(),
			listGroups(),
			forumAccounts(list),
			peopleOf(list),
			badgeEntries(list)
		]);
		ctx = {
			order: settings.member_tags,
			defs: settings.custom_roles,
			known: settings.custom_roles.map((r) => r.key),
			groups,
			before: groupsBefore(groups, o?.before),
			accounts,
			people,
			badges,
			me: session.user?.shortname ?? null,
			change: o?.change
		};
	} catch (e) {
		console.error('montada: member tags bookkeeping could not read its data', e);
		await flagStale();
		o?.onProgress?.(total, total);
		return { failed: list };
	}

	const failed = new Set<string>();
	let done = 0;
	try {
		await pool(list, IN_FLIGHT, async (user) => {
			try {
				await recalcOne(user, ctx);
			} catch (e) {
				console.error(`montada: member tags bookkeeping failed for ${user}`, e);
				failed.add(user);
			}
			o?.onProgress?.(++done, total);
		});
		if (failed.size) await flagStale();
	} finally {
		invalidateEveryTab(SUB.badges);
		invalidate(SUB.people);
	}
	return { failed: list.filter((u) => failed.has(u)) };
};

/**
 * Recalculates `users` (see the module comment): per person, the /people record (created with
 * their current role as own_role, or member when a Moderator group could explain their
 * moderator role), then the account roles (the ladder and the custom roles, one write), then
 * `/badges/<user>` (deleted when empty). At most 4 people at a time; waits for any run already
 * going in this tab. Every failure is listed and flags the status stale.
 */
export function recalc(users: string[], o?: Progress): Promise<{ failed: string[] }> {
	return exclusive((run) => run(users, o));
}

/** What a Re-apply did not manage, and the gone accounts whose data it removed. */
export interface ReapplyResult {
	failed: string[];
	/** Accounts no longer in the forum whose tags, records and memberships were removed. */
	removed: string[];
}

/**
 * Recalculates everyone who has a /people record, a /badges entry, a group membership, the
 * forum's moderator or admin role, or any defined custom role (retired included). Accounts that
 * no longer exist (not visible to the caller, or holding no forum role) lose their /badges
 * entry, /people record and group memberships; those it fully cleaned up are listed as
 * `removed`, the others as `failed`. Clears the stale flag when nothing failed. Throws
 * (changing nothing) when it can't read who is who.
 */
export function reapplyAll(o?: Progress): Promise<ReapplyResult> {
	return exclusive(async (run) => {
		const [groups, people, badges, staff, holders] = await Promise.all([
			listGroups(),
			allPeople(),
			allBadges(),
			staffShortnames(),
			currentSettings().then((s) => customRoleHolders(s.custom_roles.map((r) => r.key)))
		]);
		const everyone = [
			...new Set([
				...staff,
				...holders,
				...people.keys(),
				...badges.keys(),
				...groups.flatMap((g) => g.members)
			])
		];
		const accounts = await forumAccounts(everyone);
		const gone = new Set(
			everyone.filter((u) => {
				const a = accounts.get(u);
				return !a || a.role === 'anonymous';
			})
		);

		const failed = new Set<string>();
		for (const g of groups) {
			const left = g.members.filter((m) => gone.has(m));
			if (!left.length) continue;
			try {
				await cleanGroup({ ...g, members: g.members.filter((m) => !gone.has(m)) });
			} catch (e) {
				console.error(`montada: could not drop gone accounts from group ${g.key}`, e);
				left.forEach((m) => failed.add(m));
			}
		}
		for (const u of gone) {
			try {
				if (badges.has(u)) await dropBadge(u);
				if (people.has(u)) await dropPerson(u);
			} catch (e) {
				console.error(`montada: could not drop the member tags data of ${u}`, e);
				failed.add(u);
			}
		}
		if (gone.size) {
			invalidate(SUB.groups);
			invalidateEveryTab(SUB.badges);
		}

		const res = await run(
			everyone.filter((u) => !gone.has(u)),
			o
		);
		res.failed.forEach((u) => failed.add(u));
		if (failed.size) await flagStale();
		else await clearStale();
		return {
			failed: everyone.filter((u) => failed.has(u)),
			removed: everyone.filter((u) => gone.has(u) && !failed.has(u))
		};
	});
}
