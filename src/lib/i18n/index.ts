import { addMessages, init, locale, waitLocale } from 'svelte-i18n';
import type { Locale } from '$lib/model/types';
import { i18n } from './state.svelte';

export { i18n };

const STORAGE_KEY = 'montada.locale';
export const LOCALES: readonly Locale[] = ['ar', 'en'];

export type Messages = Parameters<typeof addMessages>[1];

// Every {en,ar}/<area>.json is registered under the namespace <area>, so a key is used as
// $_('<area>.<key>'). Tracks add an area by adding both files. The admin-only areas are left
// out here: $lib/i18n/admin adds them for the back office and the setup wizard. So are the
// Classic, Saha, Jawab and Halqa layouts' areas: $lib/i18n/classic, $lib/i18n/saha,
// $lib/i18n/jawab and $lib/i18n/halqa add them with those layouts' lazily loaded parts.
const files = import.meta.glob<Messages>(
	[
		'./*/*.json',
		'!./*/{admin,authpage,customize,followstatus,invitesadmin,membertags,roles,setup,theme2}.json',
		'!./*/classic.json',
		'!./*/saha.json',
		'!./*/jawab.json',
		'!./*/halqa.json'
	],
	{ eager: true, import: 'default' }
);

const AREA_FILE = /^\.\/(en|ar)\/([\w-]+)\.json$/;

/** The area names of a set of {en,ar}/<area>.json files. */
export function areasOf(set: Record<string, unknown>): string[] {
	const out = new Set<string>();
	for (const path of Object.keys(set)) {
		const m = AREA_FILE.exec(path);
		if (m) out.add(m[2]);
	}
	return [...out].sort();
}

/** One locale's messages of a set of area files, keyed by area. */
export function messagesFor(set: Record<string, Messages>, l: Locale): Messages {
	const out: Messages = {};
	for (const [path, messages] of Object.entries(set)) {
		const m = AREA_FILE.exec(path);
		if (m && m[1] === l) out[m[2]] = messages;
	}
	return out;
}

/** The areas every page has (the rest are the admin areas and the Classic, Saha and Jawab layouts'). */
export const CORE_AREAS: readonly string[] = areasOf(files);

export function dirFor(l: Locale): 'rtl' | 'ltr' {
	return l === 'ar' ? 'rtl' : 'ltr';
}

export function isLocale(v: unknown): v is Locale {
	return v === 'en' || v === 'ar';
}

/** The locale the visitor picked with the toggle, if any. */
export function getStoredLocale(): Locale | null {
	try {
		const v = localStorage.getItem(STORAGE_KEY);
		return isLocale(v) ? v : null;
	} catch {
		return null;
	}
}

function apply(l: Locale, persist: boolean): void {
	locale.set(l);
	i18n.locale = l;
	i18n.dir = dirFor(l);
	if (typeof document !== 'undefined') {
		document.documentElement.lang = l;
		document.documentElement.dir = dirFor(l);
	}
	if (persist) {
		try {
			localStorage.setItem(STORAGE_KEY, l);
		} catch {
			// storage unavailable: the choice lasts for this page only
		}
	}
}

let initialized = false;

/** Registers every area file and activates `l` (without remembering it as the visitor's choice). */
export async function setupI18n(l: Locale): Promise<void> {
	if (!initialized) {
		for (const loc of LOCALES) addMessages(loc, messagesFor(files, loc));
		init({ fallbackLocale: 'en', initialLocale: l });
		initialized = true;
	}
	apply(l, false);
	await waitLocale(l);
}

/** The visitor's explicit choice: switches svelte-i18n, `<html lang dir>`, and remembers it. */
export function setLocale(l: Locale): void {
	apply(l, true);
}
