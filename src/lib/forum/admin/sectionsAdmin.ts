// Section writes for the back-office (Classic layout). Sections live in the forum settings;
// a category names its section in its own body, so deleting a section clears those first.
import { patch } from '$lib/dmart/client';
import { SUB } from '$lib/model/paths';
import type { Category, I18nText, Section } from '$lib/model/types';
import { CATEGORY_KEY } from './keys';
import { updateSettings } from './settingsAdmin';

const MAX = 64;

/** A `CATEGORY_KEY`-valid key from the name's Latin letters and digits, unique among `taken`. */
export function sectionKeyFor(name: I18nText, taken: readonly string[]): string {
	const base =
		(name.en ?? name.ar ?? '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, MAX - 6) || 'section';
	let key = base;
	for (let n = 2; taken.includes(key) || !CATEGORY_KEY.test(key); n++) key = `${base}_${n}`;
	return key;
}

/** Pure. Moves `key` one place; at either end, or for an unknown key, nothing changes. */
export function moveSection(sections: readonly Section[], key: string, dir: -1 | 1): Section[] {
	const next = [...sections];
	const i = next.findIndex((s) => s.key === key);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= next.length) return next;
	[next[i], next[j]] = [next[j], next[i]];
	return next;
}

/** Adds a section at the end; its key is made from the name. Returns what was added. */
export async function addSection(name: I18nText): Promise<Section> {
	let added!: Section;
	await updateSettings((s) => {
		added = {
			key: sectionKeyFor(
				name,
				s.sections.map((x) => x.key)
			),
			name
		};
		return { ...s, sections: [...s.sections, added] };
	});
	return added;
}

export async function renameSection(key: string, name: I18nText): Promise<void> {
	await updateSettings((s) => ({
		...s,
		sections: s.sections.map((x) => (x.key === key ? { ...x, name } : x))
	}));
}

/**
 * Pure. `fresh` (the stored sections) in `order`'s key order; sections `order` doesn't name (one
 * added since) keep their order at the end, and keys `fresh` lacks (one deleted since) are skipped.
 */
export function orderedLike(fresh: readonly Section[], order: readonly string[]): Section[] {
	const at = new Map(order.map((k, i) => [k, i]));
	const rank = (s: Section) => at.get(s.key) ?? order.length;
	return fresh
		.map((s, i) => ({ s, i }))
		.sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
		.map(({ s }) => s);
}

/**
 * Saves the sections in `next`'s order: the stored ones as read now, reordered, so an add or a
 * rename made meanwhile (another tab, another admin) is kept.
 */
export async function reorderSections(next: readonly Section[]): Promise<void> {
	const order = next.map((x) => x.key);
	await updateSettings((s) => ({ ...s, sections: orderedLike(s.sections, order) }));
}

/**
 * Clears `section` on every category naming `key` (a light body write), then removes the
 * section. A failed clear stops here: readers treat a missing section as none, so a half-done
 * delete leaves the forum readable and can be run again.
 */
export async function deleteSection(key: string, categories: readonly Category[]): Promise<void> {
	for (const c of categories) {
		if (c.section !== key) continue;
		await patch('content', SUB.categories, c.key, {
			payload: { content_type: 'json', schema_shortname: 'category', body: { section: null } }
		});
	}
	await updateSettings((s) => ({ ...s, sections: s.sections.filter((x) => x.key !== key) }));
}
