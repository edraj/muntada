// Member tag definitions (spec "Tag definitions: in settings"): `settings.member_tags`, saved
// through updateSettings with a change that touches nothing else. Renaming, recolouring and
// reordering change settings only; deleting a custom tag also takes it from every group,
// /people record and /badges entry, then recalculates whoever held it.
import { isBuiltinTag } from '$lib/model/defaults';
import { SUB } from '$lib/model/paths';
import type { MemberTag } from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';
import { placeBefore, stepItem } from './adminLists';
import { allBadges, allPeople, cleanGroup, listGroups } from './badgeData';
import { exclusive, markStale, type Progress } from './bookkeeping';
import { hasText, updateSettings } from './settingsAdmin';

/** Custom tag keys: `t` + 8 lowercase letters or digits (newKey('t')). */
export const TAG_KEY = /^t[a-z0-9]{8}$/;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * What keeps a tag from saving, as i18n keys (empty when it can be saved): a key that is
 * neither a built-in's nor a custom one's, no name in either language, a colour that isn't hex.
 */
export function validateMemberTag(tag: MemberTag): string[] {
	const errs: string[] = [];
	if (!isBuiltinTag(tag.key) && !TAG_KEY.test(tag.key)) errs.push('membertags.err_key');
	if (!hasText(tag.name)) errs.push('membertags.err_name_required');
	if (typeof tag.color !== 'string' || !HEX.test(tag.color.trim()))
		errs.push('membertags.err_color');
	return errs;
}

/**
 * How many people show each tag: one read of every `/badges` entry, a key counted once per
 * person. A tag no one shows is missing from the map.
 */
export async function countTagHolders(): Promise<Map<string, number>> {
	const counts = new Map<string, number>();
	for (const tags of (await allBadges()).values())
		for (const k of new Set(tags)) counts.set(k, (counts.get(k) ?? 0) + 1);
	return counts;
}

/**
 * How a save treats the stored list (ruling R14): `create` adds a new tag and refuses a key
 * that is already there; `edit` changes a tag in place and refuses one that is gone (another
 * tab deleted it), so a form left open never brings a deleted tag back.
 */
export interface SaveTagOptions {
	mode: 'create' | 'edit';
}

/**
 * Creates a custom tag (added last) or edits an existing tag in place, as `o.mode` says. A
 * built-in keeps its key and stays built-in; only its names and colour change. The check runs
 * on the settings as stored now: `membertags.err_key_taken` for a create whose key exists,
 * `membertags.err_tag_gone` for an edit whose tag does not.
 */
export async function saveMemberTag(tag: MemberTag, o: SaveTagOptions): Promise<void> {
	const errs = validateMemberTag(tag);
	if (errs.length) throw new Error(errs[0]);
	const clean: MemberTag = {
		key: tag.key,
		builtin: isBuiltinTag(tag.key),
		name: { en: tag.name.en?.trim() ?? '', ar: tag.name.ar?.trim() ?? '' },
		color: tag.color.trim()
	};
	await updateSettings((s) => {
		const at = s.member_tags.findIndex((t) => t.key === clean.key);
		if (o.mode === 'create' && at >= 0) throw new Error('membertags.err_key_taken');
		if (o.mode === 'edit' && at < 0) throw new Error('membertags.err_tag_gone');
		const member_tags =
			at >= 0 ? s.member_tags.map((t, i) => (i === at ? clean : t)) : [...s.member_tags, clean];
		return { ...s, member_tags };
	});
}

/** Moves a tag one place up (-1) or down (1) in the display order; at either end, nothing moves. */
export async function moveMemberTag(key: string, delta: -1 | 1): Promise<void> {
	await updateSettings((s) => ({ ...s, member_tags: stepItem(s.member_tags, key, delta) }));
}

/** Puts a tag before another (null = last), from the settings as stored now; a key that is gone changes nothing. */
export async function placeMemberTag(key: string, before: string | null): Promise<void> {
	await updateSettings((s) => ({
		...s,
		member_tags: placeBefore(s.member_tags, (t) => t.key, key, before)
	}));
}

/**
 * Deletes a custom tag (built-ins are refused): out of settings first (from then on nothing
 * shows it), then out of every group and every /people record, then everyone who held it (in
 * a group, directly, or in /badges) is recalculated, which rewrites their /badges entry.
 */
export async function deleteMemberTag(key: string, o?: Progress): Promise<{ failed: string[] }> {
	if (isBuiltinTag(key)) throw new Error('membertags.err_builtin_delete');
	return exclusive(async (recalc) => {
		const [groups, people, badges] = await Promise.all([listGroups(), allPeople(), allBadges()]);
		const inGroups = groups.filter((g) => g.tags.includes(key));
		const holders = [
			...new Set([
				...inGroups.flatMap((g) => g.members),
				...[...people].filter(([, p]) => p?.tags.includes(key)).map(([u]) => u),
				...[...badges].filter(([, t]) => t.includes(key)).map(([u]) => u)
			])
		];

		await updateSettings((s) => ({
			...s,
			member_tags: s.member_tags.filter((t) => t.key !== key || t.builtin)
		}));

		// A group that keeps the key (its write failed) shows nothing for it any more, but its
		// members are listed as failed and the status flagged, so the admin knows.
		const failed = new Set<string>();
		for (const g of inGroups) {
			try {
				await cleanGroup({ ...g, tags: g.tags.filter((t) => t !== key) });
			} catch (e) {
				console.error(`montada: could not remove tag ${key} from group ${g.key}`, e);
				g.members.forEach((m) => failed.add(m));
			}
		}
		if (inGroups.length) invalidate(SUB.groups);
		const groupFailed = failed.size > 0;

		const res = await recalc(holders, {
			onProgress: o?.onProgress,
			change: (p) => (p.tags.includes(key) ? { ...p, tags: p.tags.filter((t) => t !== key) } : p)
		});
		res.failed.forEach((u) => failed.add(u));
		if (groupFailed && res.failed.length === 0) {
			// (recalc flags the status itself when one of its own writes failed)
			try {
				await markStale();
			} catch (e) {
				console.error('montada: could not flag member tags as out of date', e);
			}
		}
		return { failed: holders.filter((u) => failed.has(u)) };
	});
}
