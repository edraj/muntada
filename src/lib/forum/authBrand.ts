import type { ForumSettings, I18nText, Locale } from '$lib/model/types';

/** What the sign-in pages' brand panel shows. */
export interface AuthBrand {
	title: string;
	description: string;
	/** The forum's uploaded logo, or null (the panel then draws the forum's default mark). */
	logo: string | null;
}

/** `t` in `locale`, else in the other locale, trimmed; '' when both are blank. */
function textIn(t: I18nText, locale: Locale): string {
	const other: Locale = locale === 'ar' ? 'en' : 'ar';
	return t[locale]?.trim() || t[other]?.trim() || '';
}

/**
 * The brand panel of /login, /register and /reset: the admin's sign-in page title and
 * description (each falling back to the other locale), else the forum name and tagline.
 */
export function authBrand(
	settings: Pick<ForumSettings, 'name' | 'tagline' | 'auth_page'>,
	locale: Locale,
	logoUrl: string | null
): AuthBrand {
	return {
		title: textIn(settings.auth_page.title, locale) || textIn(settings.name, locale),
		description: textIn(settings.auth_page.description, locale) || textIn(settings.tagline, locale),
		logo: logoUrl || null
	};
}
