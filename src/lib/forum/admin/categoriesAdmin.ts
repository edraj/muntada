// Category tree writes for the back-office (spec §7, §10). A category is two records: the entry
// `/categories/<key>` (schema `category`) and the folder `/c/<tier>/<key>` that holds its
// threads, whose body is only its content policy. Every write here is safe to run again.
import { create, getEntry, patch, query, remove, update } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { moveCategoryTier } from '$lib/dmart/tree';
import { tombstone } from '$lib/forum/reports';
import { fetchCategories } from '$lib/forum/settings';
import { isLayoutKey } from '$lib/layouts/keys';
import { keyHeldByRole, withoutCategory } from '$lib/model/customRoles';
import { toCategory } from '$lib/model/mappers';
import { threadSchemaName } from '$lib/model/names';
import { SUB, categoryPath, tierPath } from '$lib/model/paths';
import { TEMPLATE_MAX, storedTemplate } from '$lib/model/template';
import { slowSeconds } from '$lib/model/slowMode';
import { autoCloseDaysOf } from '$lib/model/autoClose';
import { REPLY_TIERS, TIERS, TIER_KEYS } from '$lib/model/tiers';
import type { Category, CustomRole, Section, TierKey } from '$lib/model/types';
import { categoryFolderBody } from '$lib/setup/installer';
import { isCategoryKey } from './keys';
import { categoryReports, rerouteReports } from './moderation';
import { currentSettings, hasText, updateSettings } from './settingsAdmin';

export { CATEGORY_KEY } from './keys';

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const ICON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * i18n error keys (empty when valid). `others` is every OTHER category: all of them for a new
 * one, all but the stored version of this one for an edit. `postTypeKeys` is the forum's post
 * type keys; when given, unknown types are flagged. `existing`: the key is the stored one,
 * which cannot change, so its format is not judged (an older or hand-made key stays editable).
 * A new key may not hold `__` (custom roles can't grant it: dmart reads `__…__` in a grant as a
 * magic word), nor be one a custom role's `applied` or `ceiling` still names (`roles`, the
 * settings' `custom_roles`): the server may still grant on it, so the new category would get an
 * old role's powers (custom roles spec, "Category changes"). `sections` is the forum's sections:
 * when given, a category's `section` must be one of them (or none). Its starting text for new
 * threads holds at most TEMPLATE_MAX characters, and its auto-close is off or one of
 * AUTO_CLOSE_DAYS.
 */
export function validateCategory(
	c: Category,
	others: Category[],
	postTypeKeys?: string[],
	opts?: { existing?: boolean; roles?: readonly CustomRole[]; sections?: readonly Section[] }
): string[] {
	const errs = new Set<string>();
	const fresh = !opts?.existing;
	if (fresh && !isCategoryKey(c.key)) errs.add('customize.err_key_format');
	else if (fresh && c.key.includes('__')) errs.add('customize.err_key_underscores');
	else if (others.some((o) => o.key === c.key)) errs.add('customize.err_key_taken');
	else if (fresh && opts?.roles && keyHeldByRole(c.key, opts.roles))
		errs.add('customize.err_key_in_role');

	if (!hasText(c.name)) errs.add('customize.err_name_required');

	if (c.parent !== null && c.parent !== undefined) {
		const parent = others.find((o) => o.key === c.parent);
		if (c.parent === c.key) errs.add('customize.err_parent_self');
		else if (!parent) errs.add('customize.err_parent_missing');
		else if (parent.parent) errs.add('customize.err_parent_depth');
		// nesting is one level: a category with sub-forums cannot become a sub-forum
		if (others.some((o) => o.parent === c.key)) errs.add('customize.err_parent_depth');
	}

	if (!c.post_types.length) errs.add('customize.err_post_types_required');
	else if (postTypeKeys && c.post_types.some((k) => !postTypeKeys.includes(k)))
		errs.add('customize.err_post_type_unknown');

	if (!Object.hasOwn(TIERS, c.tier)) errs.add('customize.err_tier');
	if (c.color && !HEX.test(c.color)) errs.add('customize.err_color');
	if (c.icon && (c.icon.length > 64 || !ICON.test(c.icon))) errs.add('customize.err_icon');
	if (
		opts?.sections &&
		!c.parent &&
		c.section != null &&
		!opts.sections.some((s) => s.key === c.section)
	)
		errs.add('customize.err_section_missing');
	if (c.layout != null && !isLayoutKey(c.layout)) errs.add('customize.err_layout');
	if ((c.template ?? '').length > TEMPLATE_MAX) errs.add('templates.err_too_long');
	if (c.auto_close_days != null && autoCloseDaysOf(c.auto_close_days) === null)
		errs.add('autoclose.err_days');
	return [...errs];
}

/**
 * The access levels the category form offers, in TIER_KEYS order. The private one (`priv`) waits
 * for custom roles to be ready (`ready.private`: probeCustomRoles, after "Update forum"); the two
 * members-reply ones (REPLY_TIERS) wait for their marker (`ready.reply`: probeReplyLevels). A
 * level already on the category, or one the form has it picked for (`kept`), stays on offer.
 */
export function tierChoices(
	ready: { private: boolean; reply: boolean },
	...kept: (TierKey | null | undefined)[]
): readonly TierKey[] {
	return TIER_KEYS.filter((t) =>
		t === 'priv'
			? ready.private || kept.includes(t)
			: REPLY_TIERS.includes(t)
				? ready.reply || kept.includes(t)
				: true
	);
}

/**
 * The stored body of a category entry: exactly the Category fields. No starting text is a null
 * `template`: dmart's update merges the body, and a null takes a stored one away.
 */
function entryBody(c: Category): Category {
	return {
		key: c.key,
		name: c.name,
		description: c.description,
		icon: c.icon,
		color: c.color,
		order: c.order,
		parent: c.parent ?? null,
		post_types: [...c.post_types],
		tier: c.tier,
		section: c.section ?? null,
		layout: c.layout ?? null,
		template: storedTemplate(c.template),
		// slow mode (model/slowMode.ts): null takes a stored one away
		slow_mode_seconds: slowSeconds(c.slow_mode_seconds) || null,
		// off is a null: dmart's update merges the body, and a null takes a stored one away
		auto_close_days: autoCloseDaysOf(c.auto_close_days)
	};
}

const entryAttrs = (c: Category) => ({
	payload: { content_type: 'json', schema_shortname: 'category', body: entryBody(c) }
});

/** Folder bodies are validated strictly by dmart: the content policy and nothing else. */
const folderAttrs = (c: Pick<Category, 'post_types'>) => ({
	payload: { content_type: 'json', body: categoryFolderBody(c) }
});

async function writePolicy(c: Category): Promise<void> {
	await update('folder', tierPath(c.tier), c.key, folderAttrs(c));
}

/** Same resource types and the same set of thread schemas. */
function samePolicy(stored: unknown, want: Record<string, unknown>): boolean {
	const b = (stored ?? {}) as Record<string, unknown>;
	const set = (v: unknown) =>
		[...new Set(Array.isArray(v) ? (v as string[]) : [])].sort().join('|');
	return (
		set(b.content_resource_types) === set(want.content_resource_types) &&
		set(b.content_schema_shortnames) === set(want.content_schema_shortnames)
	);
}

type Folder = { payload?: { body?: unknown } } | null;

const folderAt = (tier: TierKey, key: string) =>
	getEntry('folder', tierPath(tier), key) as Promise<Folder>;

async function countContent(subpath: string, exact: boolean): Promise<number> {
	const { total } = await query({
		type: 'search',
		subpath,
		exact_subpath: exact,
		filter_types: ['content'],
		limit: 1,
		retrieve_total: true
	});
	return total;
}

/** Content at any depth under the category's folder in `tier`. */
const contentIn = (tier: TierKey, key: string) => countContent(categoryPath(tier, key), false);

/** The tiers other than the category's own that hold a folder for its key. */
async function otherFolderTiers(c: Category): Promise<TierKey[]> {
	const out: TierKey[] = [];
	for (const t of TIER_KEYS) if (t !== c.tier && (await folderAt(t, c.key))) out.push(t);
	return out;
}

/**
 * Makes the folder at the category's tier exist with the entry's content policy. A missing
 * folder is created only when no other tier holds one for this key: then a tier move stopped
 * after deleting the old folder and before patching the entry, and a folder at the stale tier
 * would hide where the threads really are (`customize.err_move_unfinished`).
 */
async function ensureFolder(c: Category): Promise<void> {
	const folder = await folderAt(c.tier, c.key);
	if (folder) {
		if (!samePolicy(folder.payload?.body, categoryFolderBody(c))) await writePolicy(c);
		return;
	}
	if ((await otherFolderTiers(c)).length) throw new Error('customize.err_move_unfinished');
	await create('folder', tierPath(c.tier), c.key, { is_active: true, ...folderAttrs(c) });
}

/**
 * Rewrites the folder policy at the category's tier when it differs from the entry's post
 * types. A missing folder (a category mid-move) is left to the move.
 */
export async function syncFolderPolicy(c: Category): Promise<void> {
	const folder = await folderAt(c.tier, c.key);
	if (folder && !samePolicy(folder.payload?.body, categoryFolderBody(c))) await writePolicy(c);
}

/**
 * Folder first, then the entry, so a category never shows before it can hold threads. Run
 * again after a failure, an existing folder (from the failed attempt) only gets its policy.
 * A key taken meanwhile (another admin) is refused before any folder is touched, and so is a
 * key a custom role's `applied` or `ceiling` still names, on a fresh read of the settings
 * (`customize.err_key_in_role`: a deleted category's key never comes back with its old powers).
 */
export async function createCategory(c: Category): Promise<void> {
	if (await getEntry('content', SUB.categories, c.key)) throw new Error('customize.err_key_taken');
	if (keyHeldByRole(c.key, (await currentSettings()).custom_roles))
		throw new Error('customize.err_key_in_role');
	if (await folderAt(c.tier, c.key)) await writePolicy(c);
	else await create('folder', tierPath(c.tier), c.key, { is_active: true, ...folderAttrs(c) });
	await create('content', SUB.categories, c.key, { is_active: true, ...entryAttrs(c) });
}

/** A post type and how many threads of it a category holds. */
export interface TypeUse {
	type: string;
	count: number;
}

/**
 * Unticking a post type narrows the folder policy, and dmart re-checks that policy on every
 * update, patch and move of the threads inside (review C-I1): the category's threads of that
 * type could then no longer be edited, soft-deleted, pinned, locked or moved. So a type is
 * removed from a category only once no thread of it is left there.
 */
export class PostTypesInUseError extends Error {
	readonly inUse: TypeUse[];
	constructor(inUse: TypeUse[]) {
		super('customize.err_type_has_threads');
		this.name = 'PostTypesInUseError';
		this.inUse = inUse;
	}
}

/** The post types `prev` allows and `next` no longer does. */
function removedTypes(prev: Category, next: Category): string[] {
	return prev.post_types.filter((k) => !next.post_types.includes(k));
}

/**
 * For each of `types`, the threads of that type in any tier's folder for `key` (a category
 * part-way through a tier move has threads in two). Only the types with threads are listed.
 */
export async function postTypesInUse(key: string, types: string[]): Promise<TypeUse[]> {
	// independent reads (one count per type and tier folder), sent together
	const counts = await Promise.all(
		types.map(async (type) => {
			const totals = await Promise.all(
				TIER_KEYS.map(async (t) => {
					const { total } = await query({
						type: 'search',
						subpath: categoryPath(t, key),
						exact_subpath: true,
						filter_types: ['content'],
						filter_schema_names: [threadSchemaName(type)],
						limit: 1,
						retrieve_total: true
					});
					return total;
				})
			);
			return { type, count: totals.reduce((a, b) => a + b, 0) };
		})
	);
	return counts.filter((u) => u.count > 0);
}

/**
 * Same tier: the folder is made right first (refusing, with nothing written, while an
 * unfinished move has the folder elsewhere), then the entry. New tier: the entry is written
 * keeping the old tier, `moveCategoryTier` moves the content and patches the tier, then the
 * folder policy is made to match the entry (a moved folder carries the source folder's
 * policy). After a failure `updateCategory(storedVersion, next)` resumes.
 */
export async function updateCategory(
	prev: Category,
	next: Category,
	onProgress?: (done: number, total: number) => void
): Promise<void> {
	if (prev.key !== next.key) throw new Error('customize.err_key_immutable');
	const inUse = await postTypesInUse(prev.key, removedTypes(prev, next));
	if (inUse.length) throw new PostTypesInUseError(inUse);
	const key = next.key;
	// Converge the reports on what the category is now, after every edit and every rerun: a
	// move that failed after its last patch leaves prev.tier === next.tier on the retry, and a
	// report filed while the entry still read as shared is private only after this sweep.
	const syncReports = async () =>
		rerouteReports(await categoryReports(key), { category: key, private: next.tier === 'priv' });
	if (prev.tier === next.tier) {
		await ensureFolder(next);
		await update('content', SUB.categories, next.key, entryAttrs(next));
		await syncReports();
		return;
	}
	// fail closed: private before anything moves into `priv`, public only after leaving it is done
	if (next.tier === 'priv')
		await rerouteReports(await categoryReports(key), { category: key, private: true });
	await update('content', SUB.categories, next.key, entryAttrs({ ...next, tier: prev.tier }));
	await moveCategoryTier({ ...entryBody(next), tier: prev.tier }, next.tier, onProgress);
	await ensureFolder(next);
	await syncReports();
}

/** Which tiers hold a folder for the category's key: the entry's own, and the others. */
interface FolderProbe {
	own: boolean;
	/** The other tiers with a folder for the key, in TIER_KEYS order. */
	others: TierKey[];
}

/**
 * One read of every tier's folder for the key, all sent together. `own` may be the entry tier's
 * read already started (inspectCategory shares it with the thread count).
 */
async function probeFolders(c: Category, own?: Promise<boolean>): Promise<FolderProbe> {
	const rest = TIER_KEYS.filter((t) => t !== c.tier);
	const [mine, ...has] = await Promise.all([
		own ?? folderAt(c.tier, c.key).then((f) => !!f),
		...rest.map(async (t) => !!(await folderAt(t, c.key)))
	]);
	return { own: mine, others: rest.filter((_, i) => has[i]) };
}

/** What the interrupted-move rules look at, read once (scanFolders). */
export interface FolderScan {
	/** The folder at the entry's tier exists. */
	own: boolean;
	/** Content at any depth under it (0 when it is missing). */
	content: number;
	/** The first other tier, in TIER_KEYS order, whose folder for the key holds content. */
	occupied: TierKey | null;
}

/**
 * The entry tier's deep count (when its folder exists), and the other tiers' folders counted one
 * after the other in tier order until one holds content.
 */
async function scanOf(c: Category, p: FolderProbe): Promise<FolderScan> {
	const firstOccupied = async () => {
		for (const t of p.others) if ((await contentIn(t, c.key)) > 0) return t;
		return null;
	};
	const [content, occupied] = await Promise.all([
		p.own ? contentIn(c.tier, c.key) : 0,
		firstOccupied()
	]);
	return { own: p.own, content, occupied };
}

const scanFolders = async (c: Category) => scanOf(c, await probeFolders(c));

/**
 * Pure. A tier move that stopped half-way: the folder at the entry's tier is missing or empty
 * AND a folder for the same key in another tier holds content. Returns that tier (the move's
 * target, to resume to) or null. A same-key folder elsewhere while the entry's own folder still
 * holds content is a stray, never offered as a move (it could make staff content public).
 */
export function unfinishedMoveIn(s: FolderScan): TierKey | null {
	if (s.own && s.content > 0) return null;
	return s.occupied;
}

/**
 * Pure. Both the entry's folder and another tier's folder hold content: a tier move to that tier
 * stopped half-way (the entry keeps its old tier until the move ends), or a stray. Returns the
 * other tier, or null. The front office lists only the entry tier's threads, so the admin must
 * be told; resuming goes through the from → to confirm, because a stray must never be moved
 * without the admin seeing where to (review C-I5).
 */
export function splitMoveIn(s: FolderScan): TierKey | null {
	if (!s.own || s.content === 0) return null;
	return s.occupied;
}

/** unfinishedMoveIn on a fresh read of the category's folders. */
export async function findUnfinishedMove(c: Category): Promise<TierKey | null> {
	return unfinishedMoveIn(await scanFolders(c));
}

/** splitMoveIn on a fresh read of the category's folders, with that tier's thread count. */
export async function findSplitMove(c: Category): Promise<{ tier: TierKey; count: number } | null> {
	const t = splitMoveIn(await scanFolders(c));
	return t ? { tier: t, count: await countContent(categoryPath(t, c.key), true) } : null;
}

/** An interrupted tier move as the category editor shows it (count null: unfinishedMoveIn). */
export interface InterruptedMove {
	tier: TierKey;
	count: number | null;
}

/**
 * What the category editor shows about `c`'s folders, from one read of them (review A4):
 * `threads` is countThreads; `move` is findUnfinishedMove's tier with a null count, or else
 * findSplitMove's answer. The tier folders are read together, once for both. A failed folder
 * read fails both.
 */
export function inspectCategory(c: Category): {
	threads: Promise<number>;
	move: Promise<InterruptedMove | null>;
} {
	// the count follows the entry tier's folder alone: a failed read in another tier must not
	// turn it into 0 threads
	const own = folderAt(c.tier, c.key).then((f) => !!f);
	const probe = probeFolders(c, own);
	const threads = own.then((o) => (o ? countContent(categoryPath(c.tier, c.key), true) : 0));
	const move = probe.then(async (p) => {
		const s = await scanOf(c, p);
		const unfinished = unfinishedMoveIn(s);
		if (unfinished) return { tier: unfinished, count: null };
		const split = splitMoveIn(s);
		return split
			? { tier: split, count: await countContent(categoryPath(split, c.key), true) }
			: null;
	});
	return { threads, move };
}

/** Threads directly in the category folder (for the "moves N threads" warning). */
export async function countThreads(c: Category): Promise<number> {
	if (!(await folderAt(c.tier, c.key))) return 0;
	return countContent(categoryPath(c.tier, c.key), true);
}

/**
 * Deletes an empty category: its reports, open and resolved, are filed under its tombstone
 * (`~<key>`, private: only admins read them, and a category created later with the same key
 * never matches them), every custom role drops it from its `powers` (settings, written only when
 * some role names it), then every folder for its key (in any tier), then the entry. The reports
 * and roles change first so that any failure is visible and run again from the category page:
 * those roles read Not applied (dmart keeps their grants on the key until they are applied
 * again, and the key can't be used for a new category until then), and a failed reports or
 * settings write deletes nothing. Refuses, changing nothing, with `customize.err_has_children`
 * while sub-forums point at it, with `customize.err_move_unfinished` after an interrupted tier
 * move, and with `customize.err_not_empty` while anything is left under any of its folders.
 * `all` defaults to a fresh read.
 */
export async function deleteCategory(c: Category, all?: Category[]): Promise<void> {
	const cats = all ?? (await fetchCategories());
	if (cats.some((o) => o.parent === c.key && o.key !== c.key))
		throw new Error('customize.err_has_children');
	if (await findUnfinishedMove(c)) throw new Error('customize.err_move_unfinished');
	const tiers: TierKey[] = [];
	for (const t of TIER_KEYS) if (await folderAt(t, c.key)) tiers.push(t);
	const counts = await Promise.all(tiers.map((t) => contentIn(t, c.key)));
	if (counts.some((n) => n > 0)) throw new Error('customize.err_not_empty');
	await rerouteReports(await categoryReports(c.key), { category: tombstone(c.key), private: true });
	if ((await currentSettings()).custom_roles.some((r) => Object.hasOwn(r.powers, c.key)))
		await updateSettings((s) => ({ ...s, custom_roles: withoutCategory(s.custom_roles, c.key) }));
	for (const t of tiers) await remove('folder', tierPath(t), c.key);
	await remove('content', SUB.categories, c.key);
}

const byOrder = (a: Category, b: Category) => a.order - b.order || a.key.localeCompare(b.key);

/**
 * Pure. Moves `movedKey` before `beforeKey` (null: to the end) among the categories with the
 * same parent and renumbers that group 10, 20, 30… Other categories are returned untouched.
 * A drop onto a category with another parent is ignored (the input is returned).
 */
export function reorder(cats: Category[], movedKey: string, beforeKey: string | null): Category[] {
	const moved = cats.find((c) => c.key === movedKey);
	if (!moved || movedKey === beforeKey) return cats;
	const parent = moved.parent ?? null;
	const sibling = (c: Category) => (c.parent ?? null) === parent;
	if (beforeKey !== null) {
		const before = cats.find((c) => c.key === beforeKey);
		if (!before || !sibling(before)) return cats;
	}
	const group = cats.filter((c) => sibling(c) && c.key !== movedKey).sort(byOrder);
	const at = beforeKey === null ? group.length : group.findIndex((c) => c.key === beforeKey);
	group.splice(at, 0, moved);
	const renumbered = group.map((c, i) => ({ ...c, order: (i + 1) * 10 }));
	let i = 0;
	return cats.map((c) => (sibling(c) ? renumbered[i++] : c));
}

/** Patches `order` on every category whose order differs between `prev` and `next`. */
export async function saveOrder(prev: Category[], next: Category[]): Promise<void> {
	for (const n of next) {
		const p = prev.find((c) => c.key === n.key);
		if (p && p.order === n.order) continue;
		await patch('content', SUB.categories, n.key, {
			payload: { content_type: 'json', schema_shortname: 'category', body: { order: n.order } }
		});
	}
}

/* ------------------------------------------------------------ editing (review C-C1) */

/** The fields a category form edits; `key` never changes and `tier` is decided apart. */
const EDITABLE = [
	'name',
	'description',
	'icon',
	'color',
	'order',
	'parent',
	'post_types',
	'section',
	'layout',
	'template',
	'slow_mode_seconds',
	'auto_close_days'
] as const;

/** A canonical JSON text: object keys sorted, so key order is never a change. */
function canon(v: unknown): string {
	return JSON.stringify(v, (_k, x) =>
		x && typeof x === 'object' && !Array.isArray(x)
			? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
			: x
	);
}

function same(field: (typeof EDITABLE)[number], a: Category, b: Category): boolean {
	if (field === 'post_types')
		return canon([...a.post_types].sort()) === canon([...b.post_types].sort());
	// no starting text, whether '' or absent
	if (field === 'template') return storedTemplate(a.template) === storedTemplate(b.template);
	// off, whether 0, null or absent
	if (field === 'slow_mode_seconds')
		return slowSeconds(a.slow_mode_seconds) === slowSeconds(b.slow_mode_seconds);
	return canon(a[field] ?? null) === canon(b[field] ?? null);
}

export interface EditPlan {
	/** What is stored once the save ends. */
	next: Category;
	/** The tier move this save makes (stored tier → picked tier), or null. */
	move: { from: TierKey; to: TierKey } | null;
	/** Set when the tier changed elsewhere since the form opened and this save keeps it. */
	keptTier: TierKey | null;
}

/**
 * Pure. A 3-way merge of an edit: `original` is the category as the form opened, `draft` the
 * form, `stored` the category as stored now. Only the fields this form changed are taken from
 * the draft; every other field keeps its stored value, so a stale form never reverts another
 * admin's change (or a reorder) it did not touch.
 * The tier moves only when the admin picked a tier in this form AND the stored tier is still
 * the one the form opened with. A form whose tier was not touched keeps the stored tier, even
 * when it changed elsewhere (`keptTier`); a picked tier on a category whose tier changed
 * elsewhere is refused (`customize.err_tier_changed`): the admin reloads it first.
 */
export function planCategoryEdit(original: Category, draft: Category, stored: Category): EditPlan {
	if (original.key !== draft.key || stored.key !== draft.key)
		throw new Error('customize.err_key_immutable');
	const next: Category = { ...stored, parent: stored.parent ?? null };
	for (const f of EDITABLE) {
		if (!same(f, original, draft)) {
			const v = structuredClone(draft[f]);
			(next as unknown as Record<string, unknown>)[f] = f === 'parent' ? (v ?? null) : v;
		}
	}
	// a sub-category sits under its parent: it has no section of its own
	if (next.parent) next.section = null;
	const picked = draft.tier !== original.tier;
	if (!picked) {
		return { next, move: null, keptTier: stored.tier !== original.tier ? stored.tier : null };
	}
	next.tier = draft.tier;
	if (stored.tier === draft.tier) return { next, move: null, keptTier: null };
	if (stored.tier !== original.tier) throw new Error('customize.err_tier_changed');
	return { next, move: { from: stored.tier, to: draft.tier }, keptTier: null };
}

/** The category as stored now, or null when it is gone. */
export async function storedCategory(key: string): Promise<Category | null> {
	const e = (await getEntry('content', SUB.categories, key)) as {
		payload?: { body?: unknown };
	} | null;
	if (!e) return null;
	return toCategory({
		resource_type: 'content',
		subpath: SUB.categories,
		shortname: key,
		attributes: { payload: e.payload ?? {} }
	} as unknown as ResponseRecord);
}

export interface EditCheck {
	stored: Category;
	plan: EditPlan;
	/** Post types this edit unticks that still have threads: the save will be refused. */
	inUse: TypeUse[];
	/** Threads the move would take along (0 when there is no move). */
	threads: number;
}

/**
 * Reads the stored category and plans the save, before any confirm: the page shows the move
 * as `plan.move.from → plan.move.to` (the fresh stored tier, never the form's snapshot) and
 * refuses the post types in `inUse`. Throws like planCategoryEdit, and
 * `customize.err_category_gone` when the category was deleted.
 */
export async function prepareCategoryEdit(original: Category, draft: Category): Promise<EditCheck> {
	const stored = await storedCategory(draft.key);
	if (!stored) throw new Error('customize.err_category_gone');
	const plan = planCategoryEdit(original, draft, stored);
	const inUse = await postTypesInUse(stored.key, removedTypes(stored, plan.next));
	const threads = plan.move ? await countThreads(stored) : 0;
	return { stored, plan, inUse, threads };
}

/**
 * Saves a category form against the freshly read stored version (planCategoryEdit). A tier
 * move runs only when `confirmed` names exactly the move the fresh read plans, so nothing
 * moves (and nobody gains read access) without the admin having confirmed that from → to;
 * otherwise `customize.err_move_unconfirmed`, with nothing written. Running it again after a
 * failure resumes the move (the entry keeps the old tier until the move ends).
 */
export async function saveCategoryEdit(
	original: Category,
	draft: Category,
	opts: {
		confirmed?: { from: TierKey; to: TierKey };
		onProgress?: (done: number, total: number) => void;
	} = {}
): Promise<EditPlan> {
	const stored = await storedCategory(draft.key);
	if (!stored) throw new Error('customize.err_category_gone');
	const plan = planCategoryEdit(original, draft, stored);
	const ok = opts.confirmed;
	if (plan.move && (!ok || ok.from !== plan.move.from || ok.to !== plan.move.to))
		throw new Error('customize.err_move_unconfirmed');
	await updateCategory(stored, plan.next, opts.onProgress);
	return plan;
}
