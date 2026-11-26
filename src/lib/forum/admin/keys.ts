// Category keys (spec §7): one rule for the back-office and the setup wizard, so a category
// created in either place can be edited in the other. Keys are part of the category's
// address and never change, so a key the back-office refuses would make a category
// permanently uneditable (final review C-I3).

/**
 * dmart's shortname rule narrowed to ASCII lowercase, digits and `_`, so category URLs stay
 * clean.
 */
export const CATEGORY_KEY = /^[a-z0-9_]{1,64}$/;

/**
 * `auto` is dmart's "generate a shortname" marker; `new` is the back office's page that creates
 * one (/admin/categories/new), so a category keyed `new` could never be opened for editing.
 */
export const RESERVED_KEYS: readonly string[] = ['auto', 'new'];

/** Whether `key` can name a new category. */
export function isCategoryKey(key: string): boolean {
	return CATEGORY_KEY.test(key) && !RESERVED_KEYS.includes(key);
}

/** What a key input stores while typing: lowercase, spaces and hyphens become `_`. */
export function toKeyInput(value: string): string {
	return value.toLowerCase().replace(/[\s-]+/g, '_');
}
