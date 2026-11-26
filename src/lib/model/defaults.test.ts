import { describe, expect, it } from 'vitest';
import {
	DAFTAR_THEME,
	isBuiltinTag,
	DEFAULT_POST_TYPES,
	OCEAN_THEME,
	THEME_PRESET_KEYS,
	defaultSettings,
	starterCategories
} from './defaults';

describe('defaults', () => {
	it('defaultSettings', () => {
		const s = defaultSettings({ name: { en: 'X' }, locale: 'ar', preset: 'ocean' });
		expect(s.access.signup).toBe('open');
		expect(s.features.reactions).toBe(true);
		expect(s.default_locale).toBe('ar');
		expect(s.name).toEqual({ en: 'X' });
		expect(s.theme.preset).toBe('ocean');
		expect(s.theme.font).toBe('noto-sans');
		expect(s.theme.readingFont).toBe('daftar-serif');
		expect(s.features.follow_alerts).toBe(false);
		expect(s.features.online).toBe(true);
		expect(s.features.top_contributors).toBe(true);
		expect(s.auth_page).toEqual({ title: {}, description: {} });
		expect(s.post_types).toHaveLength(3);
		expect(s.theme.light).toEqual(DAFTAR_THEME.light);
	});
	it('post types', () => {
		expect(DEFAULT_POST_TYPES.map((p) => p.key)).toEqual([
			'discussion',
			'question',
			'announcement'
		]);
		expect(DEFAULT_POST_TYPES.find((p) => p.key === 'question')!.qa).toBe(true);
	});
	it('ocean theme has all 21 tokens in both modes', () => {
		expect(Object.keys(OCEAN_THEME.light)).toHaveLength(21);
		expect(Object.keys(OCEAN_THEME.dark)).toHaveLength(21);
		expect(THEME_PRESET_KEYS).toEqual(['daftar', 'ocean', 'sand', 'forest', 'mono']);
	});
	it('starter categories reference existing post types', () => {
		const keys = new Set(DEFAULT_POST_TYPES.map((p) => p.key));
		const cats = starterCategories();
		expect(cats.map((c) => c.key)).toEqual(['general', 'announcements', 'qa']);
		expect(cats.map((c) => c.tier)).toEqual(['pub', 'pubstaff', 'pub']);
		for (const c of cats) for (const t of c.post_types) expect(keys.has(t)).toBe(true);
	});
});

describe('isBuiltinTag', () => {
	it('is true for admin, mod and author only', () => {
		for (const k of ['admin', 'mod', 'author']) expect(isBuiltinTag(k)).toBe(true);
		for (const k of ['tsponsor1', 'Admin', '', 'moderator']) expect(isBuiltinTag(k)).toBe(false);
	});
});

describe('defaultSettings (layout)', () => {
	it('defaults to the Default layout with no sections', () => {
		const d = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' });
		expect(d.layout).toBe('default');
		expect(d.sections).toEqual([]);
	});
});
