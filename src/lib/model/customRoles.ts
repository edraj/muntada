// Custom roles (spec "What a role allows: its dmart permissions"): the names, the parser of
// their definitions in settings, and the dmart permissions and role a definition's powers turn
// into. Pure: the writes belong to the elevated session and the installer, which use this.
import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { AUTO_CLOSE_FIELDS } from './autoClose';
import { DUPLICATE_FIELDS } from './duplicates';
import { MEMBER_PAYLOAD_TYPES } from './payloadTypes';
import type { PermissionDef, RoleDef } from './permissions';
import { TIER_KEYS } from './tiers';
import type { CustomRole, I18nText, Power } from './types';

/** The powers, in ladder order: each includes the ones before it. */
export const POWERS: readonly Power[] = ['read', 'reply', 'start', 'moderate'];

/** Whether `p` reaches `min` on the ladder (no power reaches nothing). */
export function powerAtLeast(p: Power | null | undefined, min: Power): boolean {
	if (!p || !POWERS.includes(p)) return false;
	return POWERS.indexOf(p) >= POWERS.indexOf(min);
}

/** A custom role key: `r` + 8 lowercase letters or digits (newKey('r')). */
export const CUSTOM_ROLE_KEY = /^r[a-z0-9]{8}$/;

export function customRoleName(space: string, key: string): string {
	return `${space}_cr_${key}`;
}

/** The key of a custom role of `space`: exactly `<space>_cr_` + a valid key, else null. */
export function customRoleKeyOf(role: string, space: string): string | null {
	const prefix = `${space}_cr_`;
	if (!role.startsWith(prefix)) return null;
	const key = role.slice(prefix.length);
	return CUSTOM_ROLE_KEY.test(key) ? key : null;
}

/**
 * The dmart permissions a role can hold, one per power (plus interact, and Moderate's reports,
 * moderation log entries and the staff's saved replies).
 */
export type RolePermission =
	'read' | 'interact' | 'reply' | 'start' | 'mod' | 'reports' | 'log' | 'replies';
export const ROLE_PERMISSIONS: readonly RolePermission[] = [
	'read',
	'interact',
	'reply',
	'start',
	'mod',
	'reports',
	'log',
	'replies'
];

export function customPermissionName(space: string, key: string, p: RolePermission): string {
	return `${space}_crp_${key}_${p}`;
}

/** The key and power of a custom permission of `space`: exactly `<space>_crp_<key>_<power>`. */
export function customPermissionOf(
	name: string,
	space: string
): { key: string; power: RolePermission } | null {
	const prefix = `${space}_crp_`;
	if (!name.startsWith(prefix)) return null;
	const rest = name.slice(prefix.length);
	const at = rest.indexOf('_');
	const key = rest.slice(0, at);
	const power = rest.slice(at + 1) as RolePermission;
	return at > 0 && CUSTOM_ROLE_KEY.test(key) && ROLE_PERMISSIONS.includes(power)
		? { key, power }
		: null;
}

/**
 * The names of the permissions a role with these powers lists, in buildRolePermissions' order:
 * read and interact once it has a category, then one per level it gives somewhere (Moderate
 * brings its reports, the log and saved replies). Never throws, so a leftover sweep can use it
 * on any stored definition.
 */
export function rolePermissionNames(
	space: string,
	key: string,
	powers: Readonly<Record<string, Power>>
): string[] {
	const levels = Object.values(powers);
	const out: RolePermission[] = levels.length ? ['read', 'interact'] : [];
	if (levels.includes('reply')) out.push('reply');
	if (levels.includes('start')) out.push('start');
	if (levels.includes('moderate')) out.push('mod', 'reports', 'log', 'replies');
	return out.map((p) => customPermissionName(space, key, p));
}

/** The dmart role's description: the forum's definition is the one to edit. */
export const ROLE_DESCRIPTION: I18nText = Object.freeze({
	en: 'Managed by the forum admin; change it there',
	ar: 'يديره مدير المنتدى؛ غيّره من هناك'
});

export interface CustomRoleDef extends RoleDef {
	displayname: I18nText;
	description: I18nText;
	is_active: true;
}

/** The longest name is the space + 23 characters (`_crp_` + key + `_interact`): dmart allows 64. */
const MAX_SPACE = 64 - 23;

/**
 * Whether `key` can stand in a role's grant: a category key without `__`. dmart's magic words
 * (`__current_user__`, `__all_subpaths__`) are read inside a permission's subpaths, so a key
 * holding one would name the caller's own folder, or every category, instead of itself. An
 * empty key would grant the whole tier.
 */
export function isGrantableCategory(key: string): boolean {
	return CATEGORY_KEY.test(key) && !key.includes('__');
}

// The base grants' field limits (permissions.ts): `tags` keeps moves out of every grant that
// is not Moderate, `acl` keeps per-entry ACLs out of all of them, Moderate included.
const NO_ACL = ['acl'];
/**
 * What a custom role's holder can log: the actions Moderate lets it take in its categories (pin,
 * lock, move, delete, a report resolved, a duplicate marked or unmarked). Warnings, suspensions, the queue and trust are built-in
 * staff's, so their entries never come from a custom role.
 */
export const CUSTOM_LOG_ACTIONS = [
	'pin',
	'unpin',
	'lock',
	'unlock',
	'move',
	'delete',
	'report_resolved',
	'duplicate',
	'not_duplicate'
] as const;
const NO_MOVE_IN = ['tags'];
// pins, locks, a duplicate's mark (model/duplicates.ts), a thread's own slow mode
// (model/slowMode.ts) and auto-close's mark (model/autoClose.ts): only Moderate sets them
const NO_STAFF_FLAGS = [
	'payload.body.pinned',
	'payload.body.locked',
	...DUPLICATE_FIELDS,
	'payload.body.slow_mode_seconds',
	...AUTO_CLOSE_FIELDS
];
// as for members (permissions.ts MEMBER_PAYLOAD_TYPES): posts JSON only, files only the kinds the
// app uploads (no page, SVG, Markdown or script under the forum's origin)
const POST_PAYLOAD = { 'payload.content_type': ['json'] };
const FILE_PAYLOAD = { 'payload.content_type': [...MEMBER_PAYLOAD_TYPES] };

/**
 * The dmart permissions and role a definition's powers turn into. One permission per power that
 * has at least one category (an empty `reports` filter would open every report); each category
 * listed under all eight tiers, so an access level change needs no rewrite. Categories sorted by
 * key, tiers in TIER_KEYS order. No permission writes folders.
 */
export function buildRolePermissions(
	space: string,
	role: Pick<CustomRole, 'key' | 'name' | 'powers'>
): { permissions: PermissionDef[]; role: CustomRoleDef } {
	if (space.length > MAX_SPACE) throw new Error('roles.err_space_too_long');
	if (!CUSTOM_ROLE_KEY.test(role.key))
		throw new Error(`custom role: not a valid key: ${JSON.stringify(role.key)}`);
	const entries = Object.entries(role.powers);
	for (const [k, p] of entries) {
		if (!isGrantableCategory(k))
			throw new Error(`custom role: not a category key: ${JSON.stringify(k)}`);
		if (!POWERS.includes(p)) throw new Error(`custom role: not a power: ${JSON.stringify(p)}`);
	}
	const cats = (only?: Power) =>
		entries
			.filter(([, p]) => !only || p === only)
			.map(([k]) => k)
			.sort();
	const subpaths = (keys: string[]) => ({
		[space]: keys.flatMap((k) => TIER_KEYS.map((t) => `c/${t}/${k}`))
	});
	const def = (
		p: RolePermission,
		keys: string[],
		body: Omit<PermissionDef, 'shortname' | 'subpaths' | 'conditions'> & {
			subpaths?: Record<string, string[]>;
		}
	): PermissionDef[] =>
		keys.length
			? [
					{
						shortname: customPermissionName(space, role.key, p),
						subpaths: body.subpaths ?? subpaths(keys),
						resource_types: body.resource_types,
						actions: body.actions,
						conditions: [],
						restricted_fields: body.restricted_fields,
						...(body.allowed_fields_values
							? { allowed_fields_values: body.allowed_fields_values }
							: {}),
						...(body.filter_fields_values
							? { filter_fields_values: body.filter_fields_values }
							: {})
					}
				]
			: [];
	const all = cats();
	const moderated = cats('moderate');
	const permissions = [
		def('read', all, {
			resource_types: ['content', 'folder', 'reaction', 'media', 'json'],
			actions: ['view', 'query'],
			restricted_fields: []
		}),
		// reacting and voting, as members do wherever they read
		def('interact', all, {
			resource_types: ['reaction', 'media', 'json'],
			actions: ['create'],
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL],
			allowed_fields_values: FILE_PAYLOAD
		}),
		// replies only: dmart can't tell a reply from a thread by place, so by schema (and the
		// category folder's schema policy refuses a `reply` record directly in the category)
		def('reply', cats('reply'), {
			resource_types: ['content'],
			actions: ['create'],
			allowed_fields_values: { 'payload.schema_shortname': ['reply'], ...POST_PAYLOAD },
			restricted_fields: [...NO_STAFF_FLAGS, ...NO_MOVE_IN, ...NO_ACL]
		}),
		def('start', cats('start'), {
			resource_types: ['content'],
			actions: ['create'],
			allowed_fields_values: POST_PAYLOAD,
			restricted_fields: [...NO_STAFF_FLAGS, ...NO_MOVE_IN, ...NO_ACL]
		}),
		// moves need an unrestricted create at the destination: only here, so only between
		// categories the role moderates
		def('mod', moderated, {
			resource_types: ['content', 'reaction', 'media', 'json'],
			actions: ['view', 'query', 'create', 'update', 'delete', 'unlock'],
			allowed_fields_values: FILE_PAYLOAD,
			restricted_fields: [...NO_ACL]
		}),
		def('reports', moderated, {
			subpaths: { [space]: ['reports'] },
			resource_types: ['content'],
			actions: ['view', 'query', 'update'],
			restricted_fields: [...NO_ACL],
			filter_fields_values: `@payload.body.category:${moderated.join('|')}`
		}),
		// the moderation log (feature 9): the role's moderation actions are recorded, as a built-in
		// moderator's are, but it only appends (no read, so no private entry either): entries about
		// its own categories, never private ones (an action in a private category goes unlogged
		// rather than shown to the built-in moderators), only the actions it can take (never a
		// trust_due, which an admin's browser acts on), no ACL, no move in
		def('log', moderated, {
			subpaths: { [space]: ['modlog'] },
			resource_types: ['content'],
			actions: ['create'],
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL],
			filter_fields_values:
				`@payload.body.private:false @payload.body.category:${moderated.join('|')} ` +
				`@payload.body.action:${CUSTOM_LOG_ACTIONS.join('|')}`
		}),
		// saved replies for staff (round 3): the library anyone who moderates somewhere shares,
		// read and written whole (it is about no category: one grant, whichever categories the
		// role moderates), as the built-in moderators' mod_replies; no ACL, no move in
		def('replies', moderated, {
			subpaths: { [space]: ['staff_replies'] },
			resource_types: ['content'],
			actions: ['view', 'query', 'create', 'update', 'delete'],
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		})
	].flat();
	return {
		permissions,
		role: {
			shortname: customRoleName(space, role.key),
			permissions: permissions.map((p) => p.shortname),
			grantable_by: [`${space}_admin`],
			displayname: { ...role.name },
			description: { ...ROLE_DESCRIPTION },
			is_active: true
		}
	};
}

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

function parseText(v: unknown): I18nText {
	const out: I18nText = {};
	if (!isObject(v)) return out;
	if (typeof v.en === 'string') out.en = v.en;
	if (typeof v.ar === 'string') out.ar = v.ar;
	return out;
}

/** The entries with a grantable category key and a known power (never touching the prototype). */
function parsePowers(v: unknown): Record<string, Power> {
	if (!isObject(v)) return {};
	return Object.fromEntries(
		Object.entries(v).filter(
			(e): e is [string, Power] => isGrantableCategory(e[0]) && POWERS.includes(e[1] as Power)
		)
	);
}

/**
 * The keys of the roles applied with no categories (`applied` is `{}`), stored beside them in
 * settings as `applied_none`. dmart 1.7.14 and later leave `{}` out of the payloads they return,
 * so without this list such a role would read back as never applied (null).
 */
export function appliedNoneKeys(roles: readonly CustomRole[]): string[] {
	return roles
		.filter((r) => r.applied !== null && Object.keys(r.applied).length === 0)
		.map((r) => r.key);
}

/**
 * The custom roles stored in settings: entries without a valid key and later entries reusing
 * one are dropped, and so are unknown powers. A missing or malformed `applied` reads as null
 * (dmart leaves out a stored null), unless the role's key is in `appliedNone` (settings'
 * `applied_none`, see appliedNoneKeys): then it is `{}`. A stored `{}` stays `{}` (a role applied
 * with no categories, as dmart 1.7.13 and older return it). A `ceiling` is kept only when it is a
 * map (missing or malformed: none). `retired` only when it is `true`.
 */
export function parseCustomRoles(raw: unknown, appliedNone?: unknown): CustomRole[] {
	if (!Array.isArray(raw)) return [];
	const none = new Set(
		Array.isArray(appliedNone) ? appliedNone.filter((k) => typeof k === 'string') : []
	);
	const seen = new Set<string>();
	const out: CustomRole[] = [];
	for (const r of raw) {
		if (!isObject(r) || typeof r.key !== 'string' || !CUSTOM_ROLE_KEY.test(r.key)) continue;
		if (seen.has(r.key)) continue;
		seen.add(r.key);
		out.push({
			key: r.key,
			name: parseText(r.name),
			description: parseText(r.description),
			powers: parsePowers(r.powers),
			applied: isObject(r.applied) ? parsePowers(r.applied) : none.has(r.key) ? {} : null,
			...(isObject(r.ceiling) ? { ceiling: parsePowers(r.ceiling) } : {}),
			...(r.retired === true ? { retired: true as const } : {})
		});
	}
	return out;
}

/* ------------------------------------------------------------------ status and category changes */

/** The same category → power entries (key order aside); null (never applied) is never the same. */
export function samePowers(
	a: Readonly<Record<string, Power>> | null,
	b: Readonly<Record<string, Power>>
): boolean {
	if (a === null) return false;
	const ka = Object.keys(a);
	return (
		ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k])
	);
}

/** Each category of `a` and `b` at the higher of its two levels (a ceiling over both). */
export function maxPowers(
	a: Readonly<Record<string, Power>>,
	b: Readonly<Record<string, Power>>
): Record<string, Power> {
	const out = new Map(Object.entries(a));
	for (const [k, p] of Object.entries(b)) {
		const now = out.get(k);
		if (!now || POWERS.indexOf(p) > POWERS.indexOf(now)) out.set(k, p);
	}
	return Object.fromEntries(out);
}

/**
 * What the Roles page shows: `deleting` while a retired definition waits to be removed,
 * `not_applied` while an apply is unfinished or failed (a `ceiling` is present: the server may
 * grant more than `applied` says) or the server's permissions (`applied`) aren't what the editor
 * saved (`powers`), else `applied`. A role with no categories applied as such (`{}`) is applied.
 */
export function roleStatus(r: CustomRole): 'applied' | 'not_applied' | 'deleting' {
	if (r.retired) return 'deleting';
	if (r.ceiling) return 'not_applied';
	return samePowers(r.applied, r.powers) ? 'applied' : 'not_applied';
}

/**
 * Every role without the category `key` in `powers` (a deleted category): those roles then read
 * Not applied until applied again. `applied` and `ceiling` stay as they are, since they say what
 * the server may still grant.
 */
export function withoutCategory(roles: readonly CustomRole[], key: string): CustomRole[] {
	return roles.map((r) =>
		Object.hasOwn(r.powers, key)
			? { ...r, powers: Object.fromEntries(Object.entries(r.powers).filter(([k]) => k !== key)) }
			: r
	);
}

/**
 * Whether some role's `applied` or `ceiling` (retired roles included) still names the category
 * `key`: the server may still grant on it, so a new category with that key would get the old
 * powers.
 */
export function keyHeldByRole(key: string, roles: readonly CustomRole[]): boolean {
	return roles.some(
		(r) =>
			(r.applied !== null && Object.hasOwn(r.applied, key)) ||
			(r.ceiling !== undefined && Object.hasOwn(r.ceiling, key))
	);
}
