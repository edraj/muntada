// The Users page's member tags rules (spec "Admin: Users page", "Upgrading own_role"): which
// stored tag lists disagree with the account's role, which groups make someone a moderator
// above their own role, and the direct tags the Tags dialog offers. Pure.
import { isolate, nameSeparator } from '$lib/forum/badges/display';
import { effectiveRole, liveRoleKeys, ROLE_TAGS, roleTag } from '$lib/forum/badges/rules';
import { pickText } from '$lib/format';
import type {
	AccountRole,
	CustomRole,
	ForumRole,
	Locale,
	MemberGroup,
	MemberTag
} from '$lib/model/types';
import { localName } from './adminLists';
import type { ForumUser } from './users';

/**
 * True when `stored` (the person's `/badges` keys) disagrees with the role their account holds:
 * a moderator or admin without their role tag first, a member with a role tag, a wrong role tag
 * or both. The bookkeeping writes the role tag of the account's real role first, so this is a
 * role changed outside Montada (or a lost write) for the Users page to repair. An account with no
 * forum role never needs one (the bookkeeping leaves it to Re-apply).
 */
export function needsRepair(u: ForumUser, stored: readonly string[]): boolean {
	if (u.role === 'anonymous') return false;
	const want = roleTag(u.role);
	const held = stored.filter((k) => ROLE_TAGS.includes(k));
	if (!want) return held.length > 0;
	return stored[0] !== want || held.length !== 1;
}

/** A role the Users page's repair changed (ruling R17: it says so). */
export interface RoleChange {
	/** The account as read after the repair. */
	user: ForumUser;
	from: ForumRole;
	to: ForumRole;
}

/**
 * The people whose account role differs between `before` (read before a repair) and `after`
 * (read again after it), leaving out those in `failed` and those not read again.
 */
export function roleChanges(
	before: readonly ForumUser[],
	after: readonly ForumUser[],
	failed: readonly string[] = []
): RoleChange[] {
	const was = new Map(before.map((u) => [u.shortname, u.role]));
	return after.flatMap((u) => {
		const from = was.get(u.shortname);
		return from !== undefined && from !== u.role && !failed.includes(u.shortname)
			? [{ user: u, from, to: u.role }]
			: [];
	});
}

/** Why a row reads "Moderator through <groups>": the person's own role and those groups. */
export interface Raised {
	own: AccountRole;
	groups: MemberGroup[];
}

/**
 * The groups that make `u` hold a role above their own one (`own`: their `/people` record's,
 * null when they have none), when their account holds it; else null. A person without a record
 * whom a Moderator group explains counts as a member (least privilege, as the bookkeeping does).
 */
export function raisedBy(
	u: ForumUser,
	own: AccountRole | null,
	groups: readonly MemberGroup[]
): Raised | null {
	if (u.role === 'anonymous') return null;
	const giving = groups.filter((g) => g.role !== null && g.members.includes(u.shortname));
	if (!giving.length) return null;
	const base: AccountRole = own ?? (u.role === 'moderator' ? 'member' : u.role);
	const reached = effectiveRole(
		base,
		giving.map((g) => g.role)
	);
	return reached !== base && u.role === reached ? { own: base, groups: giving } : null;
}

/**
 * The groups of `user` that give a role above `own`: choosing that own role for them leaves
 * them where those groups put them (the role confirm says so).
 */
export function keptBy(
	user: string,
	own: AccountRole,
	groups: readonly MemberGroup[]
): MemberGroup[] {
	return groups.filter(
		(g) => g.role !== null && g.members.includes(user) && effectiveRole(own, [g.role]) !== own
	);
}

/** The custom tags among `keys` that exist, in settings order (`order`), each once. */
export function directTags(keys: readonly string[], order: readonly MemberTag[]): string[] {
	const wanted = new Set(keys);
	return order.filter((t) => !t.builtin && wanted.has(t.key)).map((t) => t.key);
}

/** The groups' names in `locale` (else the key), each isolated, as one comma-separated list. */
export function groupNames(groups: readonly MemberGroup[], locale: Locale): string {
	return groups.map((g) => isolate(localName(g.name, g.key, locale))).join(nameSeparator(locale));
}

/**
 * The live custom roles `user`'s groups give, one entry per role and group (definition order,
 * then group order). Retired, not yet applied and undefined roles are left out, as they are
 * everywhere a role is given.
 */
export function customRolesFromGroups(
	user: string,
	groups: readonly MemberGroup[],
	defs: readonly CustomRole[]
): { key: string; group: MemberGroup }[] {
	const mine = groups.filter((g) => g.members.includes(user));
	return liveRoleKeys(defs).flatMap((key) =>
		mine.filter((g) => g.custom_roles.includes(key)).map((group) => ({ key, group }))
	);
}

/** `keys` in definition order (those without a definition last, by key), each once. */
export function inRoleOrder(keys: readonly string[], defs: readonly CustomRole[]): string[] {
	const order = defs.map((d) => d.key);
	const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
	return [...new Set(keys)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * A role's name for `locale`, isolated for mixed-direction lists: the other language's name when
 * it has none in this one, its key when it has no name at all (never an empty label).
 */
export function customRoleLabel(def: Pick<CustomRole, 'key' | 'name'>, locale: Locale): string {
	return isolate(pickText(def.name, locale) || def.key);
}
