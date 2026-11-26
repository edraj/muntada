import type {
	Category,
	ForumSettings,
	ForumTheme,
	I18nText,
	Locale,
	MemberTag,
	PostType
} from './types';
import { noForumPages } from './forumPages';
import { normalizeReactionColors } from './reactionColors';
import { normalizeReactionIcons } from './reactionIcons';
import { defaultSeoSettings, defaultThreadSettings } from './seo';

export const THEME_PRESET_KEYS = ['daftar', 'ocean', 'sand', 'forest', 'mono'] as const;

/** Token values for the ocean preset. theme/presets.ts reuses this. */
export const OCEAN_THEME: Pick<ForumTheme, 'light' | 'dark'> = {
	light: {
		background: '#ffffff',
		foreground: '#0f172a',
		card: '#ffffff',
		'card-foreground': '#0f172a',
		popover: '#ffffff',
		'popover-foreground': '#0f172a',
		primary: '#0369a1',
		'primary-foreground': '#f0f9ff',
		secondary: '#e0f2fe',
		'secondary-foreground': '#0c4a6e',
		muted: '#f1f5f9',
		'muted-foreground': '#64748b',
		accent: '#e0f2fe',
		'accent-foreground': '#0c4a6e',
		destructive: '#dc2626',
		border: '#e2e8f0',
		input: '#e2e8f0',
		ring: '#0369a1',
		highlight: '#fde68a',
		'highlight-foreground': '#0f172a',
		success: '#15803d'
	},
	dark: {
		background: '#0b1220',
		foreground: '#e2e8f0',
		card: '#111a2e',
		'card-foreground': '#e2e8f0',
		popover: '#111a2e',
		'popover-foreground': '#e2e8f0',
		primary: '#38bdf8',
		'primary-foreground': '#082f49',
		secondary: '#1e293b',
		'secondary-foreground': '#e2e8f0',
		muted: '#1e293b',
		'muted-foreground': '#94a3b8',
		accent: '#1e3a5f',
		'accent-foreground': '#e0f2fe',
		destructive: '#f87171',
		border: '#1e293b',
		input: '#1e293b',
		ring: '#38bdf8',
		highlight: '#4a3a0c',
		'highlight-foreground': '#fef3c7',
		success: '#4ade80'
	}
};

/** The default preset: the Daftar palette mapped onto the shadcn tokens. theme/presets.ts reuses this. */
export const DAFTAR_THEME: Pick<ForumTheme, 'light' | 'dark'> = {
	light: {
		background: '#F6F7F9',
		foreground: '#16181D',
		card: '#FFFFFF',
		'card-foreground': '#16181D',
		popover: '#FFFFFF',
		'popover-foreground': '#16181D',
		primary: '#16181D',
		'primary-foreground': '#FFFFFF',
		secondary: '#ECEEF2',
		'secondary-foreground': '#16181D',
		muted: '#ECEEF2',
		'muted-foreground': '#5E6470',
		accent: '#ECEEF2',
		'accent-foreground': '#16181D',
		destructive: '#B42318',
		border: '#E1E4E9',
		input: '#E1E4E9',
		ring: '#5E6470',
		highlight: '#FFE873',
		'highlight-foreground': '#16181D',
		success: '#126B3E'
	},
	dark: {
		background: '#0F1115',
		foreground: '#E8EAEE',
		card: '#171A20',
		'card-foreground': '#E8EAEE',
		popover: '#171A20',
		'popover-foreground': '#E8EAEE',
		primary: '#E8EAEE',
		'primary-foreground': '#16181D',
		secondary: '#22262E',
		'secondary-foreground': '#E8EAEE',
		muted: '#1D2027',
		'muted-foreground': '#A0A6B2',
		accent: '#22262E',
		'accent-foreground': '#E8EAEE',
		destructive: '#F97066',
		border: '#2A2E37',
		input: '#2A2E37',
		ring: '#A0A6B2',
		highlight: '#4A3D12',
		'highlight-foreground': '#FFF3C4',
		success: '#4ADE80'
	}
};

export const DEFAULT_POST_TYPES: PostType[] = [
	{
		key: 'discussion',
		label: { en: 'Discussion', ar: 'نقاش' },
		icon: 'message-square',
		qa: false,
		fields: []
	},
	{
		key: 'question',
		label: { en: 'Question', ar: 'سؤال' },
		icon: 'circle-help',
		qa: true,
		fields: []
	},
	{
		key: 'announcement',
		label: { en: 'Announcement', ar: 'إعلان' },
		icon: 'megaphone',
		qa: false,
		fields: []
	}
];

export const BUILTIN_TAG_KEYS = ['admin', 'mod', 'author'] as const;

/** Whether `key` is a built-in member tag's (admin, mod, author): never deleted, never given by hand. */
export function isBuiltinTag(key: string): boolean {
	return (BUILTIN_TAG_KEYS as readonly string[]).includes(key);
}

/** The three built-in member tags, mid-tone Daftar colours that work in light and dark. */
export function defaultMemberTags(): MemberTag[] {
	return [
		{ key: 'admin', builtin: true, name: { en: 'Admin', ar: 'مدير' }, color: '#b42318' },
		{ key: 'mod', builtin: true, name: { en: 'Mod', ar: 'مشرف' }, color: '#0369a1' },
		{ key: 'author', builtin: true, name: { en: 'Author', ar: 'صاحب الموضوع' }, color: '#126b3e' }
	];
}

const DEFAULT_REACTION_KINDS = ['like', 'love', 'laugh', 'insightful'];

export function defaultSettings(i: {
	name: I18nText;
	locale: Locale;
	preset: string;
	publicUrl?: string | null;
}): ForumSettings {
	return {
		name: i.name,
		tagline: {},
		default_locale: i.locale,
		theme: {
			preset: i.preset,
			light: { ...DAFTAR_THEME.light },
			dark: { ...DAFTAR_THEME.dark },
			radius: 0.5,
			font: 'noto-sans',
			readingFont: 'daftar-serif'
		},
		features: {
			reactions: true,
			reaction_kinds: [...DEFAULT_REACTION_KINDS],
			reaction_icons: normalizeReactionIcons(DEFAULT_REACTION_KINDS, null),
			reaction_colors: normalizeReactionColors(DEFAULT_REACTION_KINDS, null),
			helpful_kind: 'insightful',
			polls: true,
			attachments: true,
			max_attachment_mb: 5,
			notifications: true,
			follow_alerts: false,
			online: true,
			top_contributors: true,
			signatures: true,
			events: true
		},
		access: { require_login_to_read: false, signup: 'open' },
		auth: { password: true, otp: false },
		post_types: structuredClone(DEFAULT_POST_TYPES),
		home: { default_view: 'latest' },
		auth_page: { title: {}, description: {} },
		member_tags: defaultMemberTags(),
		custom_roles: [],
		layout: 'default',
		sections: [],
		announcement: null,
		pages: noForumPages(),
		ranks: null,
		seo: defaultSeoSettings(i.publicUrl ?? null),
		threads: defaultThreadSettings()
	};
}

export function starterCategories(): Category[] {
	return [
		{
			key: 'general',
			name: { en: 'General', ar: 'عام' },
			description: { en: 'Talk about anything.', ar: 'تحدث عن أي موضوع.' },
			icon: 'message-square',
			color: '#0369a1',
			order: 1,
			parent: null,
			post_types: ['discussion'],
			tier: 'pub'
		},
		{
			key: 'announcements',
			name: { en: 'Announcements', ar: 'الإعلانات' },
			description: { en: 'News from the team.', ar: 'أخبار من الفريق.' },
			icon: 'megaphone',
			color: '#b45309',
			order: 2,
			parent: null,
			post_types: ['announcement'],
			tier: 'pubstaff'
		},
		{
			key: 'qa',
			name: { en: 'Q&A', ar: 'أسئلة وأجوبة' },
			description: { en: 'Ask and answer questions.', ar: 'اسأل وأجب.' },
			icon: 'circle-help',
			color: '#15803d',
			order: 3,
			parent: null,
			post_types: ['question'],
			tier: 'pub'
		}
	];
}
