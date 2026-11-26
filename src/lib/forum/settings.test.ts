import { describe, it, expect, vi, beforeEach } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import { THEME_PRESETS } from '$lib/theme/presets';

const h = vi.hoisted(() => ({
	getEntry: vi.fn(),
	query: vi.fn(),
	payloadUrl: vi.fn(
		(rt: string, subpath: string, shortname: string, ext: string) =>
			`http://d:8383/public/payload/${rt}/montada/${subpath.replace(/^\/+/, '')}/${shortname}.${ext}`
	)
}));
vi.mock('$lib/dmart/client', () => h);

import {
	BRAND_ASSETS,
	chosenHelpfulKind,
	helpfulKindOf,
	normalizeSettings,
	fetchCategories,
	fetchForumEntry,
	fetchSettings
} from './settings';

const media = (shortname: string, file: string, checksum: string) => ({
	resource_type: 'media',
	shortname,
	subpath: 'settings',
	uuid: shortname,
	attributes: {
		is_active: true,
		created_at: '2026-11-17T09:00:00.000001',
		updated_at: '2026-11-17T09:00:00.000001',
		owner_shortname: 'admin1',
		payload: { content_type: 'image', body: file, checksum }
	},
	retrieve_lock_status: false
});

/** The REAL bare entry of /settings/forum (csdmart 1.7.12): no subpath, payload at top level. */
const bareSettingsEntry = (extra: Record<string, unknown> = {}) => ({
	shortname: 'forum',
	uuid: '39501fe0-c850-4deb-b95e-091845cddbea',
	is_active: true,
	created_at: '2026-11-17T08:57:47.056001',
	updated_at: '2026-11-17T08:57:47.056001',
	owner_shortname: 'dmart',
	payload: {
		content_type: 'json',
		schema_shortname: 'forum_settings',
		checksum: '5c984f5b',
		body: defaultSettings({ name: { en: 'Montada', ar: 'منتدى' }, locale: 'ar', preset: 'ocean' })
	},
	relationships: [],
	...extra
});

beforeEach(() => vi.clearAllMocks());

describe('normalizeSettings (Daftar)', () => {
	it('fills a stored v1 theme with its preset values and the reading font', () => {
		const v1 = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'sand' });
		const light = { ...v1.theme.light } as Record<string, string>;
		const dark = { ...v1.theme.dark } as Record<string, string>;
		for (const k of ['highlight', 'highlight-foreground', 'success']) {
			delete light[k];
			delete dark[k];
		}
		const theme = { ...v1.theme, light, dark } as Record<string, unknown>;
		delete theme.readingFont;
		const n = normalizeSettings({ ...v1, theme } as never);
		const sand = THEME_PRESETS.sand;
		expect(n.theme.light.highlight).toBe(sand.light.highlight);
		expect(n.theme.dark.success).toBe(sand.dark.success);
		expect(n.theme.light['highlight-foreground']).toBe(sand.light['highlight-foreground']);
		expect(n.theme.readingFont).toBe('daftar-serif');
	});
	it('missing features.follow_alerts becomes false', () => {
		const v1 = defaultSettings({ name: {}, locale: 'en', preset: 'ocean' });
		const features = { ...v1.features } as Record<string, unknown>;
		delete features.follow_alerts;
		expect(normalizeSettings({ ...v1, features } as never).features.follow_alerts).toBe(false);
	});
	it('fills online and top_contributors over stored features', () => {
		const f = normalizeSettings({ features: { polls: false } } as never).features;
		expect(f.polls).toBe(false);
		expect(f.online).toBe(true);
		expect(f.top_contributors).toBe(true);
	});
	it('a missing auth_page gets empty texts', () => {
		const stored = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' }) as never;
		delete (stored as Record<string, unknown>).auth_page;
		expect(normalizeSettings(stored).auth_page).toEqual({ title: {}, description: {} });
	});
	it('keeps a stored auth_page, filling a text it lacks', () => {
		const v = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
		const title = { en: 'Welcome', ar: 'أهلًا' };
		expect(normalizeSettings({ ...v, auth_page: { title } } as never).auth_page).toEqual({
			title,
			description: {}
		});
	});
	it('reads the Rules and About flags: a forum from before them has neither', () => {
		const v = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
		expect(v.pages).toEqual({ rules: false, about: false });
		const old = { ...v } as Record<string, unknown>;
		delete old.pages;
		expect(normalizeSettings(old as never).pages).toEqual({ rules: false, about: false });
		expect(
			normalizeSettings({ ...v, pages: { rules: true, about: 'yes' } } as never).pages
		).toEqual({ rules: true, about: false });
	});
});

describe('normalizeSettings (file attachments)', () => {
	it('leaves files out until they were saved, and makes a saved setting whole', () => {
		expect(normalizeSettings({} as never).features.files).toBeUndefined();
		expect(
			normalizeSettings({ features: { files: { on: true, kinds: ['zip', 'x'] } } } as never)
				.features.files
		).toEqual({ on: true, kinds: ['zip'], max_mb: 10, who: 'members' });
	});
});

describe('normalizeSettings (earned ranks)', () => {
	const base = () => defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });

	it('reads a forum from before ranks as none (off)', () => {
		const v = base() as unknown as Record<string, unknown>;
		delete v.ranks;
		expect(normalizeSettings(v as never).ranks).toBeNull();
	});

	it('reads a stored ladder fewest points first, and one dmart left out as empty', () => {
		const ladder = [
			{ name: { en: 'Pro' }, min: 100 },
			{ name: { en: 'New', ar: 'جديد' }, min: 0 }
		];
		expect(normalizeSettings({ ...base(), ranks: { on: true, ladder } } as never).ranks).toEqual({
			on: true,
			ladder: [ladder[1], ladder[0]]
		});
		expect(normalizeSettings({ ...base(), ranks: { on: false } } as never).ranks).toEqual({
			on: false,
			ladder: []
		});
	});
});

describe('normalizeSettings (member tags)', () => {
	const base = () => defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
	const storedWithout = (key: string) => {
		const v = base() as unknown as Record<string, unknown>;
		delete v[key];
		return v as never;
	};
	const storedWith = (extra: Record<string, unknown>) => ({ ...base(), ...extra }) as never;

	it('adds the built-in member tags when missing', () => {
		const s = normalizeSettings(storedWithout('member_tags'));
		expect(s.member_tags.map((t) => t.key)).toEqual(['admin', 'mod', 'author']);
		expect(s.member_tags.every((t) => t.builtin)).toBe(true);
		expect(s.member_tags[0].name).toEqual({ en: 'Admin', ar: 'مدير' });
	});
	it('keeps stored order and edits, and re-adds a missing built-in at the end', () => {
		const custom = { key: 't0a1b2c3d', builtin: false, name: { en: 'Sponsor' }, color: '#aa5500' };
		const mod = { key: 'mod', builtin: true, name: { en: 'Staff' }, color: '#123456' };
		const s = normalizeSettings(storedWith({ member_tags: [custom, mod] }));
		expect(s.member_tags.map((t) => t.key)).toEqual(['t0a1b2c3d', 'mod', 'admin', 'author']);
		expect(s.member_tags[1].name.en).toBe('Staff');
		expect(s.member_tags[1].color).toBe('#123456');
	});
	it('keeps the first of tags stored twice under one key (final review)', () => {
		const a = { key: 't0a1b2c3d', builtin: false, name: { en: 'First' }, color: '#aa5500' };
		const b = { ...a, name: { en: 'Second' }, color: '#00aa55' };
		const mod1 = { key: 'mod', builtin: true, name: { en: 'Staff' }, color: '#123456' };
		const mod2 = { key: 'mod', builtin: true, name: { en: 'Mods' }, color: '#654321' };
		const s = normalizeSettings(storedWith({ member_tags: [a, mod1, b, mod2] }));
		expect(s.member_tags.map((t) => t.key)).toEqual(['t0a1b2c3d', 'mod', 'admin', 'author']);
		expect(s.member_tags[0].name.en).toBe('First');
		expect(s.member_tags[0].color).toBe('#aa5500');
		expect(s.member_tags[1].name.en).toBe('Staff');
	});
	it('normalizeSettings reads custom_roles, [] when missing', () => {
		expect(normalizeSettings(storedWithout('custom_roles')).custom_roles).toEqual([]);
		const founders = {
			key: 'rk3j9x2ab',
			name: { en: 'Founders', ar: 'المؤسسون' },
			description: {},
			powers: { founders: 'read', annc: 'moderate' },
			applied: { founders: 'read' }
		};
		const s = normalizeSettings(
			storedWith({
				custom_roles: [
					founders,
					{ key: 'bad', name: {}, powers: {} },
					// dmart leaves out a stored `applied: null`
					{ key: 'r00000000', name: { en: 'New' }, powers: { a: 'reply' } }
				]
			})
		);
		expect(s.custom_roles).toEqual([
			founders,
			{
				key: 'r00000000',
				name: { en: 'New' },
				description: {},
				powers: { a: 'reply' },
				applied: null
			}
		]);
		expect(normalizeSettings(storedWith({ custom_roles: 'x' })).custom_roles).toEqual([]);
	});
	it('gives a role listed in applied_none its empty applied back', () => {
		const roles = [{ key: 'rk3j9x2ab', name: { en: 'F' }, powers: {} }];
		const listed = storedWith({ custom_roles: roles, applied_none: ['rk3j9x2ab'] });
		expect(normalizeSettings(listed).custom_roles[0].applied).toEqual({});
		expect(
			normalizeSettings(storedWith({ custom_roles: roles })).custom_roles[0].applied
		).toBeNull();
	});
	it('forces builtin=true on built-in keys and false on others', () => {
		const tags = [
			{ key: 'admin', builtin: false, name: { en: 'A' }, color: '#111111' },
			{ key: 'tzzzzzzzz', builtin: true, name: { en: 'Z' }, color: '#222222' }
		];
		const s = normalizeSettings(storedWith({ member_tags: tags }));
		expect(s.member_tags.find((t) => t.key === 'admin')!.builtin).toBe(true);
		expect(s.member_tags.find((t) => t.key === 'tzzzzzzzz')!.builtin).toBe(false);
	});
});

// dmart 1.7.14 and later leave "", null, [] and {} out of the payloads they return.
describe('normalizeSettings (post types without their empty values)', () => {
	const stored = (post_types: unknown[]) =>
		({
			...defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' }),
			post_types
		}) as never;

	it('gives a post type its empty fields, label and icon back', () => {
		const s = normalizeSettings(stored([{ key: 'discussion', qa: false }]));
		expect(s.post_types).toEqual([
			{ key: 'discussion', label: {}, icon: '', qa: false, fields: [] }
		]);
	});

	it('keeps a full post type as it is', () => {
		const pt = {
			key: 'recipe',
			label: { en: 'Recipe', ar: 'وصفة' },
			icon: 'chef-hat',
			qa: false,
			fields: [
				{ key: 'serves', label: { en: 'Serves' }, type: 'number', required: true },
				{
					key: 'level',
					label: { en: 'Level' },
					type: 'select',
					required: false,
					options: [{ value: 'easy', label: { en: 'Easy' } }]
				}
			]
		};
		expect(normalizeSettings(stored([pt])).post_types).toEqual([pt]);
	});

	it('gives a field and its options their empty labels back, and a missing qa is false', () => {
		const s = normalizeSettings(
			stored([
				{
					key: 'recipe',
					label: { en: 'Recipe' },
					icon: 'chef-hat',
					fields: [
						{ key: 'note', type: 'text', required: false },
						{ key: 'level', type: 'select', required: false, options: [{ value: 'easy' }] }
					]
				}
			])
		);
		expect(s.post_types[0].qa).toBe(false);
		expect(s.post_types[0].fields).toEqual([
			{ key: 'note', label: {}, type: 'text', required: false },
			{
				key: 'level',
				label: {},
				type: 'select',
				required: false,
				options: [{ value: 'easy', label: {} }]
			}
		]);
	});
});

describe('BRAND_ASSETS', () => {
	it('lists the settings attachments, the logo first (the setup wizard uploads it)', () => {
		expect(BRAND_ASSETS).toEqual([
			'logo',
			'favicon',
			'auth_background',
			'app_icon',
			'social_image'
		]);
	});
});

describe('settings with the bare entry dmart really returns', () => {
	it('reads the settings body and has no brand assets when there are no attachments', async () => {
		h.getEntry.mockResolvedValue(bareSettingsEntry());
		const f = await fetchForumEntry();
		expect(h.getEntry).toHaveBeenCalledWith('content', '/settings', 'forum', { attachments: true });
		expect(f?.settings.name.ar).toBe('منتدى');
		expect(f?.settings.theme.font).toBe('noto-sans');
		expect(f?.logo).toBeNull();
		expect(f?.favicon).toBeNull();
		expect(f?.auth_background).toBeNull();
		expect(f?.app_icon).toBeNull();
	});

	it('builds logo and favicon URLs from the media attachments', async () => {
		h.getEntry.mockResolvedValue(
			bareSettingsEntry({
				attachments: {
					media: [media('logo', 'logo.svg', 'aa11'), media('favicon', 'favicon.png', 'bb22')]
				}
			})
		);
		const f = await fetchForumEntry();
		expect(f?.logo).toBe(
			'http://d:8383/public/payload/media/montada/settings/forum/logo.svg?v=aa11'
		);
		expect(f?.favicon).toBe(
			'http://d:8383/public/payload/media/montada/settings/forum/favicon.png?v=bb22'
		);
		expect(f?.auth_background).toBeNull();
	});

	it('builds the sign-in background URL from the `auth_background` attachment', async () => {
		h.getEntry.mockResolvedValue(
			bareSettingsEntry({
				attachments: { media: [media('auth_background', 'auth_background.jpg', 'cc33')] }
			})
		);
		const f = await fetchForumEntry();
		expect(f?.auth_background).toBe(
			'http://d:8383/public/payload/media/montada/settings/forum/auth_background.jpg?v=cc33'
		);
		expect(f?.logo).toBeNull();
	});

	it('builds the app icon URL from the `app_icon` attachment', async () => {
		h.getEntry.mockResolvedValue(
			bareSettingsEntry({ attachments: { media: [media('app_icon', 'app_icon.png', 'dd44')] } })
		);
		const f = await fetchForumEntry();
		expect(f?.app_icon).toBe(
			'http://d:8383/public/payload/media/montada/settings/forum/app_icon.png?v=dd44'
		);
		expect(f?.logo).toBeNull();
	});

	it('is null (not installed) when the entry is missing', async () => {
		h.getEntry.mockResolvedValue(null);
		expect(await fetchSettings()).toBeNull();
	});

	it('fetchSettings reads the settings body without the attachments it would not use', async () => {
		h.getEntry.mockResolvedValue(
			bareSettingsEntry({ attachments: { media: [media('logo', 'logo.svg', 'aa11')] } })
		);
		expect(await fetchSettings()).toMatchObject({ access: expect.any(Object) });
		expect(h.getEntry).toHaveBeenLastCalledWith('content', '/settings', 'forum');
	});

	it('maps category query records (these do carry subpath and attributes)', async () => {
		h.query.mockResolvedValue({
			total: 2,
			records: [
				{
					resource_type: 'content',
					shortname: 'qa',
					subpath: 'categories',
					uuid: 'q',
					attributes: {
						payload: {
							content_type: 'json',
							schema_shortname: 'category',
							body: { name: { en: 'Q&A' }, order: 3, tier: 'pub', post_types: ['question'] }
						}
					}
				},
				{
					resource_type: 'content',
					shortname: 'general',
					subpath: 'categories',
					uuid: 'g',
					attributes: {
						payload: {
							content_type: 'json',
							schema_shortname: 'category',
							body: { name: { en: 'General' }, order: 1, tier: 'pub', post_types: [] }
						}
					}
				}
			]
		});
		const cats = await fetchCategories();
		expect(cats.map((c) => c.key)).toEqual(['general', 'qa']);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			subpath: '/categories',
			exact_subpath: true,
			retrieve_json_payload: true
		});
	});
});

describe('normalizeSettings (layout and sections)', () => {
	it('reads a forum saved before layouts as Default with no sections', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			default_locale: 'en',
			theme: { preset: 'daftar' }
		} as never);
		expect(s.layout).toBe('default');
		expect(s.sections).toEqual([]);
	});
	it('reads an unknown stored layout as Default', () => {
		expect(normalizeSettings({ name: { en: 'F' }, layout: 'bogus' } as never).layout).toBe(
			'default'
		);
	});
	it('keeps stored sections in their order and drops malformed ones', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			sections: [
				{ key: 'help', name: { en: 'Help' } },
				{ name: {} },
				{ key: 'cafe', name: { ar: 'المقهى' } },
				{ key: 'help', name: { en: 'Again' } }
			]
		} as never);
		expect(s.sections.map((x) => x.key)).toEqual(['help', 'cafe']);
		expect(s.sections[0].name).toEqual({ en: 'Help' });
	});
});

describe('normalizeSettings (malformed sections)', () => {
	const keys = (sections: unknown[]) =>
		normalizeSettings({ name: { en: 'F' }, sections } as never).sections.map((s) => s.key);

	it('drops null entries', () => {
		expect(keys([null, { key: 'help', name: { en: 'Help' } }])).toEqual(['help']);
	});
	it('drops a section whose key is missing, not a string, or off the key pattern', () => {
		expect(
			keys([
				{ name: { en: 'No key' } },
				{ key: 5, name: { en: 'Number' } },
				{ key: 'Bad key', name: { en: 'Pattern' } },
				{ key: 'help', name: { en: 'Help' } }
			])
		).toEqual(['help']);
	});
	it('drops a later section with a key already taken', () => {
		expect(
			keys([
				{ key: 'help', name: { en: 'Help' } },
				{ key: 'help', name: { en: 'Again' } }
			])
		).toEqual(['help']);
	});
	it('drops a section whose name has no text in any language', () => {
		expect(
			keys([
				{ key: 'a', name: {} },
				{ key: 'b', name: { en: '   ', ar: '' } },
				{ key: 'c', name: { en: 5 } },
				{ key: 'd', name: null },
				{ key: 'e', name: { ar: 'هـ' } }
			])
		).toEqual(['e']);
	});
});

describe('helpful_kind', () => {
	const norm = (features: Record<string, unknown>) =>
		normalizeSettings({
			name: { en: 'F' },
			features: {
				...defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' }).features,
				...features
			}
		} as never);

	it('fills a missing value with insightful', () => {
		const f = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' }).features;
		const older: Record<string, unknown> = { ...f };
		delete older.helpful_kind;
		expect(
			normalizeSettings({ name: { en: 'F' }, features: older } as never).features.helpful_kind
		).toBe('insightful');
	});
	it('keeps a stored kind that is still listed', () => {
		expect(norm({ helpful_kind: 'laugh' }).features.helpful_kind).toBe('laugh');
	});
	it('replaces a removed kind with insightful, or the first kind when it is not listed', () => {
		expect(norm({ helpful_kind: 'gone' }).features.helpful_kind).toBe('insightful');
		expect(
			norm({ helpful_kind: 'gone', reaction_kinds: ['like', 'love'] }).features.helpful_kind
		).toBe('like');
	});
	it('is null for an empty list', () => {
		expect(norm({ reaction_kinds: [] }).features.helpful_kind).toBeNull();
		expect(helpfulKindOf(null)).toBeNull();
	});
	it('keeps the kind while reactions are off; helpfulKindOf reads null, and on again it is back', () => {
		const off = norm({ reactions: false, helpful_kind: 'laugh' });
		expect(off.features.helpful_kind).toBe('laugh');
		expect(helpfulKindOf(off)).toBeNull();
		const on = normalizeSettings({
			...off,
			features: { ...off.features, reactions: true }
		} as never);
		expect(on.features.helpful_kind).toBe('laugh');
		expect(helpfulKindOf(on)).toBe('laugh');
	});
	it('chosenHelpfulKind (Admin › Settings keeps its form valid with it) is the same fallback', () => {
		const f = (helpful_kind: string | null, reaction_kinds: string[]) =>
			({ helpful_kind, reaction_kinds }) as never;
		expect(chosenHelpfulKind(f('laugh', ['like', 'laugh']))).toBe('laugh');
		expect(chosenHelpfulKind(f('gone', ['like', 'insightful']))).toBe('insightful');
		expect(chosenHelpfulKind(f(null, ['love', 'like']))).toBe('love');
		expect(chosenHelpfulKind(f('like', []))).toBeNull();
		expect(chosenHelpfulKind(undefined)).toBeNull();
	});
});

describe('reaction_icons', () => {
	it('gives a body from before reaction icons one icon per listed kind', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			features: { reactions: true, reaction_kinds: ['like', 'agree'] }
		} as never);
		expect(s.features.reaction_icons).toEqual({ like: 'thumbs-up', agree: 'star' });
	});
	it('keeps stored valid icons and drops unlisted kinds and unknown icons', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			features: {
				reaction_kinds: ['love', 'agree', 'meh'],
				reaction_icons: { agree: 'rocket', meh: 'not-an-icon', gone: 'gem' }
			}
		} as never);
		expect(s.features.reaction_icons).toEqual({ love: 'heart', agree: 'rocket', meh: 'star' });
	});
	it('reads a hand-edited body whose reaction_kinds is not a list without throwing', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			features: { reaction_kinds: null, reaction_icons: { like: 'rocket' } }
		} as never);
		expect(s.features.reaction_icons).toEqual({});
	});
	it('a new forum has the default kinds’ icons', () => {
		const d = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' });
		expect(d.features.reaction_icons).toEqual({
			like: 'thumbs-up',
			love: 'heart',
			laugh: 'face-grinning',
			insightful: 'lightbulb'
		});
	});
});

describe('reaction_colors', () => {
	it('gives a body from before reaction colors the defaults, plain for custom kinds', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			features: { reactions: true, reaction_kinds: ['like', 'agree'] }
		} as never);
		expect(s.features.reaction_colors).toEqual({ like: 'blue', agree: 'plain' });
	});
	it('keeps stored valid colors (plain too) and drops unlisted kinds and unknown colors', () => {
		const s = normalizeSettings({
			name: { en: 'F' },
			features: {
				reaction_kinds: ['love', 'like', 'agree', 'meh'],
				reaction_colors: { like: 'plain', agree: 'teal', meh: 'nope', gone: 'red' }
			}
		} as never);
		expect(s.features.reaction_colors).toEqual({
			love: 'red',
			like: 'plain',
			agree: 'teal',
			meh: 'plain'
		});
	});
	it('a new forum has the default kinds’ colors', () => {
		const d = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' });
		expect(d.features.reaction_colors).toEqual({
			like: 'blue',
			love: 'red',
			laugh: 'amber',
			insightful: 'gold'
		});
	});
});

describe('the events switch', () => {
	it('is on for a new forum, and off for a stored body without it (until "Update forum")', () => {
		expect(defaultSettings({ name: {}, locale: 'en', preset: 'daftar' }).features.events).toBe(
			true
		);
		expect(normalizeSettings({} as never).features.events).toBe(false);
		expect(normalizeSettings({ features: { events: true } } as never).features.events).toBe(true);
		expect(normalizeSettings({ features: { events: false } } as never).features.events).toBe(false);
	});
});
