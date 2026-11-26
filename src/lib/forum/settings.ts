import { getEntry, query } from '$lib/dmart/client';
import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { isLayoutKey } from '$lib/layouts/keys';
import { normalizeAnnouncement } from '$lib/model/announcement';
import { filesSettings } from '$lib/model/files';
import { normalizeForumPagesSet } from '$lib/model/forumPages';
import { normalizeRanks } from '$lib/model/ranks';
import { parseCustomRoles } from '$lib/model/customRoles';
import { defaultMemberTags, defaultSettings, isBuiltinTag } from '$lib/model/defaults';
import { toCategory } from '$lib/model/mappers';
import { SUB } from '$lib/model/paths';
import { normalizeReactionColors } from '$lib/model/reactionColors';
import { normalizeReactionIcons } from '$lib/model/reactionIcons';
import { normalizeSeoSettings, normalizeThreadSettings } from '$lib/model/seo';
import type {
	Category,
	FieldType,
	ForumSettings,
	I18nText,
	MemberTag,
	PostType,
	PostTypeField,
	Section
} from '$lib/model/types';
import { THEME_PRESETS, isPresetKey } from '$lib/theme/presets';
import { mediaFile, mediaFileUrl } from './attachments';

/**
 * The settings entry is content `/settings/forum`; the logo, the favicon, the sign-in pages'
 * background image, the app icon and the social share card image are media attachments on it.
 */
export const SETTINGS_SHORTNAME = 'forum';
export const BRAND_ASSETS = [
	'logo',
	'favicon',
	'auth_background',
	'app_icon',
	'social_image'
] as const;
export type BrandAsset = (typeof BRAND_ASSETS)[number];

export interface ForumEntry {
	settings: ForumSettings;
	/** payloadUrl of the `logo` attachment, or null. */
	logo: string | null;
	/** payloadUrl of the `favicon` attachment, or null. */
	favicon: string | null;
	/** payloadUrl of the `auth_background` attachment (the sign-in panel's image), or null. */
	auth_background: string | null;
	/** payloadUrl of the `app_icon` attachment (the installed app's icon), or null. */
	app_icon: string | null;
	/** payloadUrl of the `social_image` attachment (default 1200x630 OG card), or null. */
	social_image: string | null;
}

type Raw = Record<string, unknown> & Partial<ForumSettings>;

/**
 * Keeps the stored tags in their stored order (a key stored twice: its first entry), forces
 * `builtin` from the key, and appends any built-in the stored list lacks (with its default name
 * and colour).
 */
function normalizeMemberTags(raw: unknown): MemberTag[] {
	const defaults = defaultMemberTags();
	const seen = new Set<string>();
	const stored = Array.isArray(raw)
		? (raw as Partial<MemberTag>[]).filter((t): t is Partial<MemberTag> & { key: string } => {
				if (!t || typeof t.key !== 'string' || seen.has(t.key)) return false;
				seen.add(t.key);
				return true;
			})
		: [];
	const out: MemberTag[] = stored.map((t) => {
		const d = defaults.find((x) => x.key === t.key);
		return {
			key: t.key,
			builtin: isBuiltinTag(t.key),
			name: t.name ?? d?.name ?? {},
			color: t.color ?? d?.color ?? '#5e6470'
		};
	});
	for (const d of defaults) if (!out.some((t) => t.key === d.key)) out.push(d);
	return out;
}

/**
 * A section the admin may save and readers keep (spec §6.1): a key that follows the category key
 * pattern and a name with text in some language. `validateSettings` refuses what this refuses and
 * `normalizeSettings` drops it, so one bad stored section never blocks every later settings save.
 */
export function isWellFormedSection(s: unknown): s is Section {
	if (!s || typeof s !== 'object') return false;
	const { key, name } = s as { key?: unknown; name?: unknown };
	if (typeof key !== 'string' || !CATEGORY_KEY.test(key)) return false;
	if (!name || typeof name !== 'object') return false;
	const { en, ar } = name as { en?: unknown; ar?: unknown };
	return (
		(typeof en === 'string' && en.trim() !== '') || (typeof ar === 'string' && ar.trim() !== '')
	);
}

/** Keeps the well-formed stored sections in their order (a key stored twice: its first entry). */
function normalizeSections(raw: unknown): Section[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const out: Section[] = [];
	for (const s of raw) {
		if (!isWellFormedSection(s) || seen.has(s.key)) continue;
		seen.add(s.key);
		out.push({ key: s.key, name: s.name });
	}
	return out;
}

type Loose = Record<string, unknown>;
const looseOf = (v: unknown): Loose => (v && typeof v === 'object' ? (v as Loose) : {});
const textOf = (v: unknown): I18nText => looseOf(v) as I18nText;
const strOf = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * A stored post type with every key the app reads. dmart 1.7.14 and later leave `""`, `null`,
 * `[]` and `{}` out of the payloads they return, so a post type with no custom fields comes back
 * without `fields`, and a label with no text without `label`.
 */
function normalizePostType(raw: unknown): PostType {
	const pt = looseOf(raw);
	return {
		key: strOf(pt.key),
		label: textOf(pt.label),
		icon: strOf(pt.icon),
		qa: pt.qa === true,
		fields: (Array.isArray(pt.fields) ? pt.fields : []).map((f): PostTypeField => {
			const field = looseOf(f);
			return {
				key: strOf(field.key),
				label: textOf(field.label),
				type: (strOf(field.type) || 'text') as FieldType,
				required: field.required === true,
				...(Array.isArray(field.options)
					? {
							options: field.options.map((o) => ({
								value: strOf(looseOf(o).value),
								label: textOf(looseOf(o).label)
							}))
						}
					: {})
			};
		})
	};
}

/**
 * The helpful kind from the kind list alone (reactions on or off): the stored kind if it is still
 * listed, else `insightful` if listed, else the first listed kind, else null. Admin › Settings
 * keeps its form's choice valid with it.
 */
export function chosenHelpfulKind(f: ForumSettings['features'] | undefined): string | null {
	const kinds = f?.reaction_kinds ?? [];
	if (f?.helpful_kind && kinds.includes(f.helpful_kind)) return f.helpful_kind;
	if (kinds.includes('insightful')) return 'insightful';
	return kinds[0] ?? null;
}

/**
 * The reaction kind Jawab's "helpful" vote toggles, as read: null while reactions are off, else
 * the chosen kind (normalizeSettings keeps the admin's choice stored while reactions are off).
 */
export function helpfulKindOf(settings: ForumSettings | null): string | null {
	const f = settings?.features;
	return f?.reactions ? chosenHelpfulKind(f) : null;
}

/** Fills anything an older or hand-edited settings body lacks with the defaults. */
export function normalizeSettings(raw: Raw): ForumSettings {
	const presetKey = raw.theme?.preset ?? 'daftar';
	const d = defaultSettings({
		name: raw.name ?? {},
		locale: raw.default_locale === 'en' ? 'en' : 'ar',
		preset: presetKey
	});
	// A theme stored before Daftar lacks the new tokens: fill them from its own preset.
	const preset = isPresetKey(presetKey) ? THEME_PRESETS[presetKey] : null;
	const next: ForumSettings = {
		...d,
		name: raw.name ?? d.name,
		tagline: raw.tagline ?? d.tagline,
		default_locale: d.default_locale,
		theme: {
			...d.theme,
			...raw.theme,
			light: { ...d.theme.light, ...preset?.light, ...raw.theme?.light },
			dark: { ...d.theme.dark, ...preset?.dark, ...raw.theme?.dark }
		},
		features: { ...d.features, ...raw.features },
		access: { ...d.access, ...raw.access },
		auth: { ...d.auth, ...raw.auth },
		post_types: Array.isArray(raw.post_types)
			? raw.post_types.map(normalizePostType)
			: d.post_types,
		home: { ...d.home, ...raw.home },
		auth_page: { ...d.auth_page, ...raw.auth_page },
		member_tags: normalizeMemberTags(raw.member_tags),
		custom_roles: parseCustomRoles(raw.custom_roles, raw.applied_none),
		layout: isLayoutKey(raw.layout) ? raw.layout : 'default',
		sections: normalizeSections(raw.sections),
		announcement: normalizeAnnouncement(raw.announcement),
		pages: normalizeForumPagesSet(raw.pages),
		ranks: normalizeRanks(raw.ranks),
		seo: normalizeSeoSettings(raw.seo),
		threads: normalizeThreadSettings(raw.threads)
	};
	next.features.helpful_kind = chosenHelpfulKind(next.features);
	next.features.reaction_icons = normalizeReactionIcons(
		next.features.reaction_kinds,
		raw.features?.reaction_icons
	);
	next.features.reaction_colors = normalizeReactionColors(
		next.features.reaction_kinds,
		raw.features?.reaction_colors
	);
	// A body without the switch is a forum from before events: off until "Update forum" (its
	// `events` step) switches them on. Defaults are on for a new forum only.
	next.features.events = raw.features?.events === true;
	// File attachments (model/files.ts): kept only once saved (absent reads as off), made whole
	if (raw.features?.files !== undefined && raw.features?.files !== null)
		next.features.files = filesSettings(raw.features.files);
	else delete next.features.files;
	return next;
}

/** Settings plus the brand asset URLs, in one request. Null when the forum is not installed. */
export async function fetchForumEntry(): Promise<ForumEntry | null> {
	const e = await getEntry('content', SUB.settings, SETTINGS_SHORTNAME, { attachments: true });
	const body = e?.payload?.body;
	if (!e || !body || typeof body !== 'object') return null;
	const url = (k: BrandAsset) => {
		const f = mediaFile(e, k);
		return f ? mediaFileUrl(SUB.settings, SETTINGS_SHORTNAME, f) : null;
	};
	return {
		settings: normalizeSettings(body as Raw),
		logo: url('logo'),
		favicon: url('favicon'),
		auth_background: url('auth_background'),
		app_icon: url('app_icon'),
		social_image: url('social_image')
	};
}

/** The settings alone (no brand asset URLs, so no attachment lookup). Null when not installed. */
export async function fetchSettings(): Promise<ForumSettings | null> {
	const body = (await getEntry('content', SUB.settings, SETTINGS_SHORTNAME))?.payload?.body;
	return body && typeof body === 'object' ? normalizeSettings(body as Raw) : null;
}

/** Every category entry under /categories, sorted by `order` (then key). */
export async function fetchCategories(opts?: { space?: string }): Promise<Category[]> {
	const { records } = await query(
		{
			subpath: SUB.categories,
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['category'],
			retrieve_json_payload: true,
			limit: 1000
		},
		opts
	);
	return records.map(toCategory).sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
}
