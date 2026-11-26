import type { Locale } from '$lib/model/types';

/**
 * The active UI locale as rune state, for code that needs a typed `Locale`
 * (e.g. `pickText(cat.name, i18n.locale)`). Kept in sync by setupI18n/setLocale;
 * templates translate with svelte-i18n's `$_('<area>.<key>')`.
 */
export const i18n = $state<{ locale: Locale; dir: 'rtl' | 'ltr' }>({ locale: 'ar', dir: 'rtl' });
