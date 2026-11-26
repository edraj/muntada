import type { ForumRole, TierKey } from './types';

type Who = 'members' | 'staff' | 'roles';

/** Who may read, start threads and reply in each tier. Most tiers have one rule for both. */
export const TIERS: Record<
	TierKey,
	{ read: 'public' | 'members' | 'staff' | 'roles'; start: Who; reply: Who }
> = {
	pub: { read: 'public', start: 'members', reply: 'members' },
	pubreply: { read: 'public', start: 'staff', reply: 'members' },
	pubstaff: { read: 'public', start: 'staff', reply: 'staff' },
	mem: { read: 'members', start: 'members', reply: 'members' },
	memreply: { read: 'members', start: 'staff', reply: 'members' },
	memstaff: { read: 'members', start: 'staff', reply: 'staff' },
	staff: { read: 'staff', start: 'staff', reply: 'staff' },
	priv: { read: 'roles', start: 'roles', reply: 'roles' }
};

/** Every tier, in order: the single list the other tier lists import. */
export const TIER_KEYS: readonly TierKey[] = [
	'pub',
	'pubreply',
	'pubstaff',
	'mem',
	'memreply',
	'memstaff',
	'staff',
	'priv'
];
/** The tiers whose access follows the base roles; `priv` is reached through custom roles. */
export const SHARED_TIERS: readonly TierKey[] = TIER_KEYS.filter((t) => t !== 'priv');
/** The tiers where staff start threads and members reply. */
export const REPLY_TIERS: readonly TierKey[] = ['pubreply', 'memreply'];
const RANK: Record<ForumRole, number> = { anonymous: 0, member: 1, moderator: 2, admin: 3 };

function isStaff(role: ForumRole): boolean {
	return RANK[role] >= RANK.moderator;
}

function canRead(role: ForumRole, tier: TierKey, requireLogin: boolean): boolean {
	const read = TIERS[tier].read;
	if (read === 'roles') return role === 'admin';
	if (isStaff(role)) return true;
	if (role === 'member') return read !== 'staff';
	return !requireLogin && read === 'public';
}

export function readableTiers(role: ForumRole, requireLogin: boolean): TierKey[] {
	return TIER_KEYS.filter((t) => canRead(role, t, requireLogin));
}

function canDo(role: ForumRole, who: Who): boolean {
	if (who === 'roles') return role === 'admin';
	if (isStaff(role)) return true;
	return role === 'member' && who === 'members';
}

export function canStart(role: ForumRole, tier: TierKey): boolean {
	return canDo(role, TIERS[tier].start);
}

export function canReply(role: ForumRole, tier: TierKey): boolean {
	return canDo(role, TIERS[tier].reply);
}

/** React / vote: members may do this in every tier they can read except staff and private. */
export function canInteract(role: ForumRole, tier: TierKey): boolean {
	if (TIERS[tier].read === 'roles') return role === 'admin';
	if (isStaff(role)) return true;
	return role === 'member' && TIERS[tier].read !== 'staff';
}

export function forumRoleOf(roles: string[], space: string): ForumRole {
	const has = (r: string) => roles.includes(`${space}_${r}`);
	if (has('admin')) return 'admin';
	if (has('moderator')) return 'moderator';
	// a suspended member still reads as one (its role keeps the reads; isSuspended takes the
	// writes away)
	if (has('member') || has('suspended')) return 'member';
	return 'anonymous';
}

/** Whether the account is suspended: it holds the space's suspended role (feature 7). */
export function isSuspended(roles: readonly string[], space: string): boolean {
	return roles.includes(`${space}_suspended`);
}

/** The i18n key of a tier's plain-words label (a core area: front-office errors name tiers too). */
export function tierLabelKey(tier: TierKey): string {
	return `common.tier_${tier}`;
}
