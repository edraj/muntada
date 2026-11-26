// What a person may do (custom roles spec, "What a person may do (client): accessFor"): read,
// reply, start threads, react and moderate, per category, and the scopes their forum-wide lists
// and counts query. Pure. dmart decides in any case; this mirrors its grants so the screens offer
// what the server allows, and a person without custom roles queries exactly the tiers they did
// before roles existed.
import { POWERS, customRoleKeyOf, powerAtLeast } from './customRoles';
import { categoryPath, tierPath } from './paths';
import { canInteract as baseInteract, canReply, canStart, readableTiers } from './tiers';
import type { Category, CustomRole, ForumRole, Power, Thread, TierKey } from './types';

/** At most this many category scopes join the forum-wide lists and counts (category order). */
export const ROLE_SCOPES_MAX = 16;

/** What the rules need of a category. */
export type CategoryRef = Pick<Category, 'key' | 'tier'>;

/** A thread's category, as the rules see it. */
export function catOf(t: Pick<Thread, 'category' | 'tier'>): CategoryRef {
	return { key: t.category, tier: t.tier };
}

export interface Access {
	/** Whole tiers by base role. */
	tiers: TierKey[];
	/**
	 * `/c/<tier>` per whole tier, then `/c/<tier>/<cat>` for each readable category outside them
	 * (at most ROLE_SCOPES_MAX, category order).
	 */
	scopes: string[];
	/** Readable category keys the cap left out of `scopes`. */
	overflow: string[];
	/** The live custom roles held (definition there, not retired, applied), sorted keys. */
	held: string[];
	/** The highest power any held role's `applied` gives the category, or null. */
	level(c: CategoryRef): Power | null;
	canRead(c: CategoryRef): boolean;
	canReply(c: CategoryRef): boolean;
	canStart(c: CategoryRef): boolean;
	canInteract(c: CategoryRef): boolean;
	canModerate(c: CategoryRef): boolean;
	/** A built-in moderator or admin, or a held role at Moderate in some category. */
	moderatesAny: boolean;
	/** Moderates only through roles (not a built-in moderator or admin). */
	scoped: boolean;
	/** Keys of the categories passing canModerate, category order. */
	moderated: string[];
}

/**
 * The person's powers. `accountRoles` are the account's dmart roles; `customRoles` the forum's
 * definitions; `categories` in the order scopes, overflow and moderated follow. A held role is an
 * account role `<space>_cr_<key>` whose definition exists, isn't retired and was applied: its
 * `applied` powers are what the server grants, never `powers` (not applied yet) or `ceiling`
 * (admin bookkeeping).
 */
export function accessFor(i: {
	space: string;
	role: ForumRole;
	accountRoles: readonly string[];
	customRoles: readonly CustomRole[];
	categories: readonly Category[];
	requireLogin: boolean;
	/** Suspended (feature 7): reads as its role, and may write nothing. */
	suspended?: boolean;
}): Access {
	const { role } = i;
	const writes = i.suspended !== true;
	const tiers = readableTiers(role, i.requireLogin);
	const whole = new Set<TierKey>(tiers);

	const live = new Map<string, Record<string, Power>>();
	for (const r of i.customRoles) if (!r.retired && r.applied) live.set(r.key, r.applied);
	const held = [
		...new Set(
			i.accountRoles
				.map((r) => customRoleKeyOf(r, i.space))
				.filter((k): k is string => k !== null && live.has(k))
		)
	].sort();

	const levels = new Map<string, Power>();
	for (const k of held) {
		for (const [cat, p] of Object.entries(live.get(k)!)) {
			if (!POWERS.includes(p)) continue;
			const now = levels.get(cat);
			if (!now || POWERS.indexOf(p) > POWERS.indexOf(now)) levels.set(cat, p);
		}
	}
	const level = (c: CategoryRef): Power | null => levels.get(c.key) ?? null;
	const at = (c: CategoryRef, min: Power) => powerAtLeast(level(c), min);

	const staff = role === 'moderator' || role === 'admin';
	const canRead = (c: CategoryRef) => whole.has(c.tier) || at(c, 'read');
	const canModerate = (c: CategoryRef) =>
		writes &&
		(role === 'admin' || (role === 'moderator' && c.tier !== 'priv') || at(c, 'moderate'));

	const scopes = tiers.map(tierPath);
	const overflow: string[] = [];
	let extra = 0;
	for (const c of i.categories) {
		if (whole.has(c.tier) || !at(c, 'read')) continue;
		if (extra < ROLE_SCOPES_MAX) {
			scopes.push(categoryPath(c.tier, c.key));
			extra++;
		} else overflow.push(c.key);
	}
	const moderated = i.categories.filter(canModerate).map((c) => c.key);
	const moderatesAny = staff || moderated.length > 0;

	return {
		tiers,
		scopes,
		overflow,
		held,
		level,
		canRead,
		canReply: (c) => writes && (canReply(role, c.tier) || at(c, 'reply')),
		canStart: (c) => writes && (canStart(role, c.tier) || at(c, 'start')),
		canInteract: (c) => writes && (baseInteract(role, c.tier) || at(c, 'read')),
		canModerate,
		moderatesAny,
		scoped: moderatesAny && !staff,
		moderated
	};
}

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);

/**
 * The scope that holds `subpath` (the scope itself or below it, by whole segments), or null.
 * Scopes never overlap; the longest wins all the same.
 */
export function scopeOf(subpath: string, scopes: readonly string[]): string | null {
	const p = slash(subpath);
	let best: string | null = null;
	for (const s of scopes) {
		if ((p === s || p.startsWith(s + '/')) && (!best || s.length > best.length)) best = s;
	}
	return best;
}
