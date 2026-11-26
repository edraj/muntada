// Forum settings writes for the back-office: the settings entry, its brand assets, and the
// require-login switch (spec §8, §10, §19). Everything here runs as the forum admin except the
// one role reactivation dmart reserves for a global admin.
import { usableIcon } from '$lib/app/manifest';
import { getConfig } from '$lib/config';
import { DmartError, remove, update, upload, type DmartOps } from '$lib/dmart/client';
import { isLayoutKey } from '$lib/layouts/keys';
import {
	BRAND_ASSETS,
	chosenHelpfulKind,
	fetchSettings,
	isWellFormedSection,
	type BrandAsset
} from '$lib/forum/settings';
import { announcementErrors } from '$lib/model/announcement';
import { appliedNoneKeys } from '$lib/model/customRoles';
import { filesErrors } from '$lib/model/files';
import { roleName } from '$lib/model/names';
import { ranksErrors } from '$lib/model/ranks';
import { seoErrors, threadSettingsErrors } from '$lib/model/seo';
import { SUB } from '$lib/model/paths';
import { isReactionColorKey, reactionColorKey } from '$lib/model/reactionColors';
import {
	BUILTIN_REACTION_ICONS,
	isBuiltinReactionKind,
	isReactionIconKey
} from '$lib/model/reactionIcons';
import { TOKEN_NAMES } from '$lib/theme/css';
import { FONTS } from '$lib/theme/fonts';
import type { ForumSettings, I18nText } from '$lib/model/types';

const MGMT = 'management';
const SETTINGS_ENTRY = 'forum';

/**
 * Message of the errors this module (and the other admin services) throw: an i18n key, in
 * `customize`, or in `membertags` for the member tags and groups services.
 */
export type AdminErrorKey =
	`customize.${string}` | `membertags.${string}` | `roles.${string}` | `seo.${string}`;

/** The i18n key an admin service threw, or null for any other failure (dmart, network). */
export function adminErrorKey(e: unknown): AdminErrorKey | null {
	const m = e instanceof Error ? e.message : '';
	return /^(?:customize|membertags|roles|seo)\.[a-z_]+$/.test(m) ? (m as AdminErrorKey) : null;
}

/** Whether dmart refused a save because the stored rules (schema) reject the body. */
export function schemaRefused(err: unknown): boolean {
	return err instanceof DmartError && /payload failed schema validation/i.test(err.message);
}

/** Whether a failed save is an older forum refusing "Top this week" as the home page. */
export function homeTopRefused(view: ForumSettings['home']['default_view'], err: unknown): boolean {
	return view === 'top' && schemaRefused(err);
}

export const hasText = (t: I18nText | undefined): boolean => !!(t?.en?.trim() || t?.ar?.trim());

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
// A color function with plain arguments only: no nested parentheses, quotes or semicolons,
// so a token value can never end the declaration or pull in url()/var().
const COLOR_FN = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[-+.\d%\s,/a-z]*\)$/i;
const NAMED = /^[a-z]{3,20}$/i;

/** True for a plain CSS color: hex, a color function, or a named color. */
export function isCssColor(v: unknown): v is string {
	if (typeof v !== 'string') return false;
	const s = v.trim();
	return s.length <= 64 && (HEX.test(s) || COLOR_FN.test(s) || NAMED.test(s));
}

/** Reaction kinds are part of the reaction shortname `<user>_<kind>`, so they are identifiers. */
export const REACTION_KIND = /^[a-z0-9_]{1,24}$/;

type Features = ForumSettings['features'];

/**
 * The features with `raw` (trimmed, lowercased) listed as a reaction kind with `icon`, or the
 * error key: a custom kind needs an icon off the list; a built-in kind takes its default one.
 * A kind already listed keeps its place and takes the new icon. `color` (a palette key) colors
 * it; without one a listed kind keeps its color and a new one takes its default (else plain).
 */
export function withReactionKind(
	f: Features,
	raw: string,
	icon: string,
	color?: string
): Features | { error: string } {
	const kind = raw.trim().toLowerCase();
	if (!REACTION_KIND.test(kind)) return { error: 'customize.err_reaction_kind' };
	const builtin = isBuiltinReactionKind(kind);
	if (!builtin && !isReactionIconKey(icon)) return { error: 'customize.err_reaction_icon' };
	const kinds = f.reaction_kinds.includes(kind) ? f.reaction_kinds : [...f.reaction_kinds, kind];
	const next: Features = {
		...f,
		reaction_kinds: kinds,
		reaction_icons: {
			...f.reaction_icons,
			[kind]: builtin ? BUILTIN_REACTION_ICONS[kind] : icon
		},
		reaction_colors: {
			...f.reaction_colors,
			[kind]: isReactionColorKey(color)
				? color
				: reactionColorKey(kind, f.reaction_kinds.includes(kind) ? f.reaction_colors : null)
		}
	};
	return { ...next, helpful_kind: chosenHelpfulKind(next) };
}

/** The features with a listed kind's new color; unchanged for an unlisted kind or a color off the palette. */
export function withReactionColor(f: Features, kind: string, color: string): Features {
	if (!f.reaction_kinds.includes(kind) || !isReactionColorKey(color)) return f;
	return { ...f, reaction_colors: { ...f.reaction_colors, [kind]: color } };
}

/** The features without the reaction kind `kind` and its icon (the helpful kind re-picked). */
export function withoutReactionKind(f: Features, kind: string): Features {
	const icons = { ...f.reaction_icons };
	delete icons[kind];
	const colors = { ...f.reaction_colors };
	delete colors[kind];
	const next: Features = {
		...f,
		reaction_kinds: f.reaction_kinds.filter((k) => k !== kind),
		reaction_icons: icons,
		reaction_colors: colors
	};
	return { ...next, helpful_kind: chosenHelpfulKind(next) };
}

/** i18n error keys for a settings body (empty when it can be saved). */
export function validateSettings(s: ForumSettings): string[] {
	const errs = new Set<string>();
	if (!hasText(s.name)) errs.add('customize.err_name_required');
	if (s.default_locale !== 'en' && s.default_locale !== 'ar') errs.add('customize.err_locale');

	const t = s.theme;
	for (const mode of [t?.light, t?.dark]) {
		for (const name of TOKEN_NAMES) if (!isCssColor(mode?.[name])) errs.add('customize.err_color');
	}
	if (!Number.isFinite(t?.radius) || t.radius < 0 || t.radius > 3) errs.add('customize.err_radius');
	if (!t || !Object.hasOwn(FONTS, t.font)) errs.add('customize.err_font');

	const f = s.features;
	const kinds = f?.reaction_kinds ?? [];
	if (
		kinds.some((k) => !REACTION_KIND.test(k)) ||
		new Set(kinds).size !== kinds.length ||
		(f?.reactions && kinds.length === 0)
	)
		errs.add('customize.err_reaction_kind');
	// a custom kind needs a picked icon; a built-in one draws its default without one
	if (
		kinds.some((k) => {
			const icon =
				f.reaction_icons && Object.hasOwn(f.reaction_icons, k) ? f.reaction_icons[k] : undefined;
			return icon === undefined ? !isBuiltinReactionKind(k) : !isReactionIconKey(icon);
		})
	)
		errs.add('customize.err_reaction_icon');
	// a missing color is filled by normalizeSettings; a stored one must be on the palette
	if (
		kinds.some(
			(k) =>
				f.reaction_colors &&
				Object.hasOwn(f.reaction_colors, k) &&
				!isReactionColorKey(f.reaction_colors[k])
		)
	)
		errs.add('customize.err_reaction_color');
	if (f?.helpful_kind != null && !kinds.includes(f.helpful_kind))
		errs.add('customize.err_helpful_kind');
	if (
		!Number.isFinite(f?.max_attachment_mb) ||
		f.max_attachment_mb < 1 ||
		f.max_attachment_mb > 100
	)
		errs.add('customize.err_max_attachment');
	for (const e of filesErrors(f?.files, null)) errs.add(e);

	if (!['open', 'invite', 'closed'].includes(s.access?.signup)) errs.add('customize.err_signup');
	if (!s.auth?.password && !s.auth?.otp) errs.add('customize.err_auth_methods');
	if (!['latest', 'top', 'categories'].includes(s.home?.default_view))
		errs.add('customize.err_home_view');
	if (!isLayoutKey(s.layout)) errs.add('customize.err_layout');
	// The same rule normalizeSettings reads them by: what it would drop, a save refuses.
	const sectionKeys = new Set<string>();
	for (const sec of Array.isArray(s.sections) ? (s.sections as unknown[]) : []) {
		if (!isWellFormedSection(sec) || sectionKeys.has(sec.key)) errs.add('customize.err_section');
		else sectionKeys.add(sec.key);
	}
	for (const e of announcementErrors(s.announcement ?? null)) errs.add(e);
	for (const e of ranksErrors(s.ranks ?? null)) errs.add(e);
	for (const e of seoErrors(s.seo)) errs.add(e);
	for (const e of threadSettingsErrors(s.threads)) errs.add(e);
	return [...errs];
}

/**
 * Rewrites `/settings/forum` with `next` (validated first; nothing is sent when invalid), with
 * `applied_none` beside the custom roles (appliedNoneKeys). The list is always sent, `[]` too:
 * dmart's update replaces an array whole, so no stale key survives.
 */
export async function saveSettings(next: ForumSettings): Promise<void> {
	const errs = validateSettings(next);
	if (errs.length) throw new Error(errs[0]);
	const body = { ...next, applied_none: appliedNoneKeys(next.custom_roles) };
	await update('content', SUB.settings, SETTINGS_ENTRY, {
		payload: { content_type: 'json', schema_shortname: 'forum_settings', body }
	});
}

/** The stored settings, read fresh (so one page's save never reverts another page's). */
export async function currentSettings(): Promise<ForumSettings> {
	const s = await fetchSettings();
	if (!s) throw new Error('customize.err_not_installed');
	return structuredClone(s);
}

/** Read the stored settings, apply `change`, save. Returns what was saved. */
export async function updateSettings(
	change: (s: ForumSettings) => ForumSettings
): Promise<ForumSettings> {
	const next = change(await currentSettings());
	await saveSettings(next);
	return next;
}

const IMAGE_TYPES = [
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/gif',
	'image/avif',
	'image/x-icon',
	'image/vnd.microsoft.icon'
];
export const BRAND_ASSET_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.avif,.ico';
export const BRAND_ASSET_MAX_MB = 2;
/** The app icon: what browsers install from (Chromium reads PNG and WebP icons). */
export const APP_ICON_ACCEPT = '.png,.webp';
const APP_ICON_TYPES = ['image/png', 'image/webp'];

const isBrandAsset = (kind: string): kind is BrandAsset =>
	(BRAND_ASSETS as readonly string[]).includes(kind);

/**
 * Refuses an app icon the forum could not be installed with: a PNG or WebP image that decodes
 * (in the browser) to a square of at least 192×192.
 */
export async function checkAppIcon(file: File): Promise<void> {
	if (!APP_ICON_TYPES.includes(file.type)) throw new Error('customize.err_app_icon_type');
	let size: { width: number; height: number };
	try {
		const bitmap = await createImageBitmap(file);
		size = { width: bitmap.width, height: bitmap.height };
		bitmap.close();
	} catch {
		// not an image after all
		throw new Error('customize.err_app_icon_type');
	}
	if (!usableIcon(size.width, size.height)) throw new Error('customize.err_app_icon_size');
}

/**
 * Uploads (or replaces) a brand asset, the `logo`, `favicon`, `auth_background` or `app_icon`
 * media attachment of `/settings/forum`. SVG is refused: opened directly from dmart's origin it
 * could run script. The app icon is checked first (checkAppIcon).
 */
export async function uploadBrandAsset(kind: BrandAsset, file: File): Promise<void> {
	if (!isBrandAsset(kind)) throw new Error('customize.err_image_type');
	if (kind === 'app_icon') await checkAppIcon(file);
	const ico = file.type === '' && /\.ico$/i.test(file.name);
	if (!IMAGE_TYPES.includes(file.type) && !ico) throw new Error('customize.err_image_type');
	if (file.size > BRAND_ASSET_MAX_MB * 1024 * 1024) throw new Error('customize.err_image_size');
	await upload('media', `${SUB.settings}/${SETTINGS_ENTRY}`, kind, file, { is_active: true });
}

/** Deletes a brand asset's media attachment from `/settings/forum`. */
export async function removeBrandAsset(kind: BrandAsset): Promise<void> {
	if (!isBrandAsset(kind)) throw new Error('customize.err_image_type');
	await remove('media', `${SUB.settings}/${SETTINGS_ENTRY}`, kind);
}

/** dmart's sign-in refusals, as the prompt's own messages. */
const ELEVATED_ERRORS: Record<number, AdminErrorKey> = {
	115: 'customize.err_otp_needed', // OTP_NEEDED: the code was just emailed
	10: 'customize.err_elevated_credentials', // INVALID_USERNAME_AND_PASS
	13: 'customize.err_elevated_credentials', // PASSWORD_NOT_VALIDATED
	110: 'customize.err_elevated_locked', // USER_ACCOUNT_LOCKED
	307: 'customize.err_otp_invalid', // OTP_INVALID
	308: 'customize.err_otp_invalid' // OTP_EXPIRED
};

/** The message key for a failure of the server-admin sign-in or session, or null for any other. */
export function elevatedErrorKey(e: unknown): AdminErrorKey | null {
	if (!(e instanceof DmartError)) return null;
	if (e.type === 'not_global_admin') return 'roles.err_not_global_admin';
	if (e.type === 'session_closed') return 'roles.err_session_closed';
	return ELEVATED_ERRORS[e.code] ?? null;
}

/**
 * What the server-admin prompt shows after a failure. 115, 307 and 308 at the sign-in lead to
 * the code field; other sign-in refusals, and a session that closed (either phase), lead back
 * to the sign-in fields; any other failure while running offers Try again with the same session.
 */
export function promptAfterError(
	e: unknown,
	phase: 'signin' | 'run'
): { step: 'signin' | 'code' | 'retry'; key: AdminErrorKey | null } {
	const key = elevatedErrorKey(e);
	if (key === 'roles.err_session_closed') return { step: 'signin', key };
	if (phase === 'run') return { step: 'retry', key: null };
	const code = e instanceof DmartError ? e.code : 0;
	if (code === 115 || code === 307 || code === 308) return { step: 'code', key };
	return { step: 'signin', key };
}

/**
 * Require-login is the `<space>_public` role switched off (spec §8). The new settings body is
 * validated first, so once the role has changed only a dmart or network failure can stop the
 * settings save, and running the call again finishes it.
 * - on: the forum admin deactivates the role first (its row-filtered grant allows exactly
 *   that), so the content is never readable while the settings say it is not.
 * - off: reactivating a role needs a dmart GLOBAL admin (§19, rulings R13/R22): `elevated` is
 *   the ops of an elevated session (openElevatedSession), which the caller closes. The role goes
 *   first, so a refused sign-in never reaches here and nothing changes.
 * The `anonymous` user is never touched (rewriting its roles would fail on `world`).
 */
export async function setRequireLogin(on: boolean, elevated?: DmartOps): Promise<void> {
	if (!on && !elevated) throw new Error('customize.err_elevation_required');
	const current = await currentSettings();
	const next: ForumSettings = {
		...current,
		access: { ...current.access, require_login_to_read: on }
	};
	const errs = validateSettings(next);
	if (errs.length) throw new Error(errs[0]);

	const role = roleName(getConfig().space, 'public');
	if (on) {
		await update('role', '/roles', role, { is_active: false }, { space: MGMT });
	} else {
		await elevated!.update('role', '/roles', role, { is_active: true }, { space: MGMT });
	}
	await saveSettings(next);
}
