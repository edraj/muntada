// What a member tag reads as on screen (member tags spec, "On posts"): its name in the UI
// language, else in the other one (an admin may fill in only one), else its key, so a chip is
// never blank.
import { pickText } from '$lib/format';
import type { Locale, MemberTag } from '$lib/model/types';

/** The tag's name in `locale`, else in the other locale, else its key (blank names skipped). */
export function tagName(tag: MemberTag, locale: Locale): string {
	const name = { en: tag.name?.en?.trim(), ar: tag.name?.ar?.trim() };
	return pickText(name, locale) || tag.key;
}

/** What separates names in a list: the Arabic comma in Arabic. */
export function nameSeparator(locale: Locale): string {
	return locale === 'ar' ? '، ' : ', ';
}

/** Every tag's name, in order, as one comma-separated list. */
export function tagNames(tags: readonly MemberTag[], locale: Locale): string {
	return tags.map((t) => tagName(t, locale)).join(nameSeparator(locale));
}

// First-strong isolate / pop directional isolate (built from code points: no raw bidi characters
// in source), so a name in the other direction never reorders the sentence around it.
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

/** `text` isolated from the sentence around it (bidi). */
export function isolate(text: string): string {
	return `${FSI}${text}${PDI}`;
}

/**
 * The built-in tags' current names (an admin may rename them), in settings order, as one list
 * for a sentence: "Admin, Mod, and Author"; in Arabic each in «», joined with و. Each name is
 * isolated.
 */
export function builtinNames(order: readonly MemberTag[], locale: Locale): string {
	const names = order
		.filter((t) => t.builtin)
		.map((t) => isolate(locale === 'ar' ? `«${tagName(t, locale)}»` : tagName(t, locale)));
	return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
}
