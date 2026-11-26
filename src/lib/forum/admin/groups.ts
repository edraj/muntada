// Member groups (spec "Groups"): admin-only teams whose members get the group's tags, its custom
// roles and, optionally, the Moderator role. Every save that can change who holds what
// recalculates the people concerned through the bookkeeping.
import { CUSTOM_ROLE_KEY } from '$lib/model/customRoles';
import { isBuiltinTag } from '$lib/model/defaults';
import { SUB } from '$lib/model/paths';
import type { I18nText, MemberGroup } from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';
import { sameSet } from './adminLists';
import { dropGroup, getGroup, groupBody, listGroups, putGroup, stringList } from './badgeData';
import { exclusive, type Progress } from './bookkeeping';
import { hasText } from './settingsAdmin';

export { getGroup, listGroups };

/** Group keys: `g` + 8 lowercase letters or digits (newKey('g')). */
export const GROUP_KEY = /^g[a-z0-9]{8}$/;

/**
 * What keeps a group from saving, as i18n keys (empty when it can be saved): a bad key, no name
 * in either language, a role other than Moderator or none, a built-in tag, a custom role key
 * that isn't one.
 */
export function validateGroup(g: MemberGroup): string[] {
	const errs: string[] = [];
	if (!GROUP_KEY.test(g.key)) errs.push('membertags.err_group_key');
	if (!hasText(g.name)) errs.push('membertags.err_group_name_required');
	// a group never grants admin (anti-goal): anything but 'moderator' or none is refused
	if (g.role !== null && g.role !== 'moderator') errs.push('membertags.err_group_role');
	if (stringList(g.tags).some(isBuiltinTag)) errs.push('membertags.err_group_tags');
	if (stringList(g.custom_roles).some((k) => !CUSTOM_ROLE_KEY.test(k)))
		errs.push('membertags.err_group_custom_roles');
	return errs;
}

/**
 * How a save treats the stored group (ruling R14, as for tags): `create` makes a new group and
 * refuses a key that is already there; `edit` changes the stored group and refuses one that is
 * gone (another tab deleted it), so a form left open never brings a deleted group back.
 */
export interface SaveGroupOptions extends Progress {
	mode: 'create' | 'edit';
}

const trimText = (t: I18nText): I18nText => ({ en: t.en?.trim() ?? '', ar: t.ar?.trim() ?? '' });

/** Whether going from `a` to `b` can change anyone's tags, role or custom roles. */
const affectsPeople = (a: MemberGroup, b: MemberGroup) =>
	!sameSet(a.members, b.members) ||
	!sameSet(a.tags, b.tags) ||
	a.role !== b.role ||
	!sameSet(a.custom_roles, b.custom_roles);

/**
 * Creates or edits a group, as `o.mode` says, then, when its members, tags, role or custom roles
 * changed, recalculates everyone who was or is in it: the members of `previous` (what the page
 * loaded, null when creating), of the stored group (another admin may have changed it since) and
 * of `next`. Refused without writing: what validateGroup lists (its first key), a create whose key
 * exists (`membertags.err_group_key_taken`), an edit whose group is gone
 * (`membertags.err_group_gone`), also when that happens between the read and the write.
 */
export async function saveGroup(
	next: MemberGroup,
	previous: MemberGroup | null,
	o: SaveGroupOptions
): Promise<{ failed: string[] }> {
	const errs = validateGroup(next);
	if (errs.length) throw new Error(errs[0]);
	const trimmed = { ...next, name: trimText(next.name), description: trimText(next.description) };
	const group: MemberGroup = {
		key: next.key,
		...(groupBody(trimmed) as Omit<MemberGroup, 'key'>)
	};
	return exclusive(async (recalc) => {
		const stored = await getGroup(group.key);
		if (o.mode === 'create' && stored) throw new Error('membertags.err_group_key_taken');
		if (o.mode === 'edit' && !stored) throw new Error('membertags.err_group_gone');
		await putGroup(group, o.mode);
		invalidate(SUB.groups);
		const before = [stored, previous].filter((g): g is MemberGroup => g !== null);
		const changed = before.length
			? before.some((b) => affectsPeople(b, group))
			: group.members.length > 0;
		if (!changed) return { failed: [] };
		const users = [...new Set([...before.flatMap((b) => b.members), ...group.members])];
		// the group as stored before this save: own roles of people without a record come from it
		return recalc(users, {
			onProgress: o.onProgress,
			before: { key: group.key, group: stored }
		});
	});
}

/**
 * Deletes a group, then recalculates everyone who was in it (they lose its tags, role and custom
 * roles).
 */
export async function deleteGroup(key: string, o?: Progress): Promise<{ failed: string[] }> {
	return exclusive(async (recalc) => {
		const stored = await getGroup(key);
		if (!stored) return { failed: [] };
		await dropGroup(key);
		invalidate(SUB.groups);
		return recalc(stored.members, { onProgress: o?.onProgress, before: { key, group: stored } });
	});
}
