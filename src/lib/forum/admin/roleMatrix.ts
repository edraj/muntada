// The role editor's powers matrix (custom roles spec, "Admin: Roles"): ticking and unticking a
// box on the power ladder, a whole column at once, which cells members already have through a
// category's access level, the summaries (the Roles list's counts, the prompt's line), the
// editor's warnings and the category page's read-only Roles list. Pure.
import { pickText } from '$lib/format';
import { isolate } from '$lib/forum/badges/display';
import { ROLE_SCOPES_MAX, type CategoryRef } from '$lib/model/access';
import { POWERS, powerAtLeast, roleStatus } from '$lib/model/customRoles';
import { TIERS } from '$lib/model/tiers';
import type { Category, CustomRole, I18nText, Locale, Power } from '$lib/model/types';

/** A translation function, as `$_` is called: the key and the message's values. */
export type Translate = (key: string, values?: Record<string, unknown>) => string;

/**
 * `powers` with the box `column` of `category` ticked (`on`) or unticked. Ticking raises the
 * level to the column (a level already past it stays). Unticking a column the level reaches
 * drops the level to the power before that column, and unticking Read removes the category;
 * unticking a column the level does not reach changes nothing. A copy.
 */
export function setPower(
	powers: Readonly<Record<string, Power>>,
	category: string,
	column: Power,
	on: boolean
): Record<string, Power> {
	const now = Object.hasOwn(powers, category) ? powers[category] : null;
	let next: Power | null = now;
	if (on) {
		if (!powerAtLeast(now, column)) next = column;
	} else if (powerAtLeast(now, column)) {
		next = POWERS[POWERS.indexOf(column) - 1] ?? null;
	}
	// (fromEntries: the category is an own key whatever it is called, `__proto__` included)
	return Object.fromEntries([
		...Object.entries(powers).filter(([k]) => k !== category),
		...(next ? [[category, next] as const] : [])
	]);
}

/** setPower for each of `categories`: a column's select-all. A copy. */
export function setColumn(
	powers: Readonly<Record<string, Power>>,
	categories: readonly string[],
	column: Power,
	on: boolean
): Record<string, Power> {
	return categories.reduce<Record<string, Power>>((acc, c) => setPower(acc, c, column, on), {
		...powers
	});
}

/**
 * The role's categories by their exact level: each category once, in `order` (the category
 * tree), then those `order` doesn't have (a category deleted meanwhile), by key.
 */
export function roleSummary(
	powers: Readonly<Record<string, Power>>,
	order: readonly string[]
): Record<Power, string[]> {
	const out: Record<Power, string[]> = { read: [], reply: [], start: [], moderate: [] };
	const known = new Set(order);
	const keys = [
		...order.filter((k) => Object.hasOwn(powers, k)),
		...Object.keys(powers)
			.filter((k) => !known.has(k))
			.sort()
	];
	for (const k of [...new Set(keys)]) {
		const p = powers[k];
		if (POWERS.includes(p)) out[p].push(k);
	}
	return out;
}

const SUMMARY_KEY: Record<Power, string> = {
	read: 'roles.summary_read',
	reply: 'roles.summary_reply',
	start: 'roles.summary_start',
	moderate: 'roles.summary_moderate'
};

/**
 * The Roles list's line for a roleSummary: "Reads 3 · starts threads in 1 · moderates 2", the
 * empty levels left out and the first letter a capital (the first part need not be Read's);
 * `roles.summary_none` for a role with no categories.
 */
export function countSummary(
	summary: Readonly<Record<Power, readonly string[]>>,
	locale: Locale,
	t: Translate
): string {
	const parts = POWERS.filter((p) => summary[p].length).map((p) =>
		t(SUMMARY_KEY[p], { count: summary[p].length })
	);
	if (!parts.length) return t('roles.summary_none');
	const line = parts.join(' · ');
	return line.charAt(0).toLocaleUpperCase(locale) + line.slice(1);
}

const PROMPT_KEY: Record<Power, string> = {
	read: 'roles.prompt_read',
	reply: 'roles.prompt_reply',
	start: 'roles.prompt_start',
	moderate: 'roles.prompt_moderate'
};

/** Names as a list in the UI language ("A, B, and C"; "أ وب وج"). */
function nameList(names: readonly string[], locale: Locale): string {
	try {
		return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
	} catch {
		return names.join(', ');
	}
}

/**
 * A role's levels in ladder order, each with its categories as one list in the UI language
 * ("A, B, and C"; in tree order, `categories`): a category's name in the UI language, else the
 * other one, else its key (never an empty label), each isolated so a name in the other direction
 * never reorders the sentence around it. Levels with no category are left out.
 */
export function levelLines(
	powers: Readonly<Record<string, Power>>,
	categories: readonly Category[],
	locale: Locale
): { power: Power; categories: string }[] {
	const byKey = new Map(categories.map((c) => [c.key, c]));
	const label = (k: string) => {
		const c = byKey.get(k);
		return isolate((c && pickText(c.name, locale)) || k);
	};
	const summary = roleSummary(
		powers,
		categories.map((c) => c.key)
	);
	return POWERS.filter((p) => summary[p].length).map((p) => ({
		power: p,
		categories: nameList(summary[p].map(label), locale)
	}));
}

/**
 * The prompt's one line about a role: "Founders: read Founders' lounge · start threads in
 * Announcements" (levelLines after the role's name, which falls back to the other language too).
 */
export function promptSummary(
	role: Pick<CustomRole, 'name' | 'powers'>,
	categories: readonly Category[],
	locale: Locale,
	t: Translate
): string {
	const parts = levelLines(role.powers, categories, locale).map((l) =>
		t(PROMPT_KEY[l.power], { categories: l.categories })
	);
	return t('roles.prompt_summary', {
		name: isolate(pickText(role.name, locale)),
		powers: parts.length ? parts.join(' · ') : t('roles.prompt_none')
	});
}

/**
 * The editor's warnings. `publishByMove`: Moderate on a category not everyone can read (`memreply`,
 * `mem`, `memstaff`, `staff` or `priv`): a role's grants list each of its categories under all eight
 * tiers, and Moderate's unrestricted create reaches the same key's folder in a public tier too,
 * so the role can publish the category's threads by moving them there (a direct dmart call;
 * accepted, custom roles spec "Security review"). `manyScopes`: more than ROLE_SCOPES_MAX
 * categories with a power in the staff or private tiers (members read the other tiers whole),
 * past what forum-wide lists show. Categories `categories` lacks are left out.
 */
export function roleWarnings(
	powers: Readonly<Record<string, Power>>,
	categories: readonly CategoryRef[]
): { publishByMove: boolean; manyScopes: boolean } {
	const tierOf = new Map(categories.map((c) => [c.key, c.tier]));
	let publishByMove = false;
	let scoped = 0;
	for (const [k, p] of Object.entries(powers)) {
		const tier = tierOf.get(k);
		if (!tier) continue;
		if (p === 'moderate' && TIERS[tier].read !== 'public') publishByMove = true;
		if (tier === 'staff' || tier === 'priv') scoped++;
	}
	return { publishByMove, manyScopes: scoped > ROLE_SCOPES_MAX };
}

/**
 * The category page's Roles list: the roles whose definition gives `category` a level (`powers`),
 * retired ones left out, the strongest level first (POWERS order, descending), then by key.
 * `notApplied`: the role reads Not applied (roleStatus), or its applied level here is not its
 * defined one. Empty for a category not saved yet (`category` '').
 */
export function categoryRoleRows(
	roles: readonly CustomRole[],
	category: string
): { key: string; name: I18nText; level: Power; notApplied: boolean }[] {
	if (!category) return [];
	const levelIn = (powers: Readonly<Record<string, Power>> | null | undefined) =>
		powers && Object.hasOwn(powers, category) ? powers[category] : null;
	return roles
		.flatMap((r) => {
			const level = levelIn(r.powers);
			const status = roleStatus(r);
			if (!level || status === 'deleting') return [];
			const notApplied = status === 'not_applied' || levelIn(r.applied) !== level;
			return [{ key: r.key, name: r.name, level, notApplied }];
		})
		.sort(
			(a, b) =>
				POWERS.indexOf(b.level) - POWERS.indexOf(a.level) ||
				(a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
		);
}
