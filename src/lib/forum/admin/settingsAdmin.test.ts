import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	patch: vi.fn(),
	remove: vi.fn(),
	query: vi.fn(),
	upload: vi.fn(),
	payloadUrl: vi.fn()
}));

/** A stand-in for the elevated session's ops: every call is recorded. */
const ops = vi.hoisted(() => ({
	query: vi.fn(),
	getEntry: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	remove: vi.fn(),
	serverSettings: vi.fn()
}));

const E = vi.hoisted(() => ({
	DmartError: class DmartError extends Error {
		code: number;
		type: string;
		constructor(message: string, code = 0, type = 'unknown') {
			super(message);
			this.code = code;
			this.type = type;
		}
	}
}));

vi.mock('$lib/dmart/client', () => ({ ...c, DmartError: E.DmartError }));
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));

import {
	adminErrorKey,
	checkAppIcon,
	elevatedErrorKey,
	promptAfterError,
	removeBrandAsset,
	saveSettings,
	homeTopRefused,
	schemaRefused,
	setRequireLogin,
	uploadBrandAsset,
	validateSettings,
	withReactionColor,
	withReactionKind,
	withoutReactionKind
} from './settingsAdmin';
import { normalizeSettings } from '$lib/forum/settings';
import { defaultSettings } from '$lib/model/defaults';
import type { ForumSettings } from '$lib/model/types';

const settings = (): ForumSettings =>
	defaultSettings({ name: { en: 'Montada', ar: 'منتدى' }, locale: 'en', preset: 'ocean' });

const writes = () => [
	...c.create.mock.calls.map((a) => ['create', ...a]),
	...c.update.mock.calls.map((a) => ['update', ...a]),
	...c.patch.mock.calls.map((a) => ['patch', ...a]),
	...c.remove.mock.calls.map((a) => ['remove', ...a])
];
const settingsWrites = () =>
	c.update.mock.calls.filter(
		([rt, sp, sn]) => rt === 'content' && sp === '/settings' && sn === 'forum'
	);
const roleWrites = () => writes().filter(([, rt]) => rt === 'role');
const touchesAnonymous = () =>
	writes().some(([, rt, , sn]) => rt === 'user' || sn === 'anonymous') ||
	ops.update.mock.calls.some(([rt, , sn]) => rt === 'user' || sn === 'anonymous');

beforeEach(() => {
	Object.values(c).forEach((f) => f.mockReset());
	Object.values(ops).forEach((f) => f.mockReset());
	c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
		rt === 'content' && sp === '/settings' && sn === 'forum'
			? { shortname: 'forum', payload: { body: settings() } }
			: null
	);
	c.update.mockResolvedValue(undefined);
	c.upload.mockResolvedValue({});
	ops.update.mockResolvedValue(undefined);
});

describe('adminErrorKey', () => {
	it('reads the i18n key an admin service threw, customize or member tags', () => {
		expect(adminErrorKey(new Error('customize.err_color'))).toBe('customize.err_color');
		expect(adminErrorKey(new Error('membertags.err_tag_gone'))).toBe('membertags.err_tag_gone');
	});

	it('is null for any other failure', () => {
		expect(adminErrorKey(new Error('Network down'))).toBeNull();
		expect(adminErrorKey(new Error('membertags.'))).toBeNull();
		expect(adminErrorKey(new Error('thread.err_x'))).toBeNull();
		expect(adminErrorKey('customize.err_color')).toBeNull();
	});
});

describe('setRequireLogin(true)', () => {
	it('saves settings and sends one update of role montada_public in management with {is_active:false}', async () => {
		await setRequireLogin(true);

		const [write] = settingsWrites();
		expect(settingsWrites()).toHaveLength(1);
		expect(write[3].payload.schema_shortname).toBe('forum_settings');
		expect(write[3].payload.body.access).toEqual({ require_login_to_read: true, signup: 'open' });
		// the rest of the stored settings is kept as it was
		expect(write[3].payload.body.name).toEqual({ en: 'Montada', ar: 'منتدى' });

		expect(roleWrites()).toEqual([
			['update', 'role', '/roles', 'montada_public', { is_active: false }, { space: 'management' }]
		]);
		expect(ops.update).not.toHaveBeenCalled();
	});

	it('never touches the anonymous user', async () => {
		await setRequireLogin(true);
		expect(touchesAnonymous()).toBe(false);
		expect(c.getEntry.mock.calls.some(([rt, , sn]) => rt === 'user' || sn === 'anonymous')).toBe(
			false
		);
	});

	it('switches the role off before the settings say so (no window where data stays public)', async () => {
		await setRequireLogin(true);
		const roleAt =
			c.update.mock.invocationCallOrder[c.update.mock.calls.findIndex(([rt]) => rt === 'role')];
		const settingsAt =
			c.update.mock.invocationCallOrder[c.update.mock.calls.findIndex(([rt]) => rt === 'content')];
		expect(roleAt).toBeLessThan(settingsAt);
	});
});

describe('setRequireLogin(false)', () => {
	it('with ops, the role update goes through them first, then the settings are saved as the forum admin', async () => {
		const order: string[] = [];
		ops.update.mockImplementation(async () => void order.push('role'));
		c.update.mockImplementation(async () => void order.push('settings'));
		await setRequireLogin(false, ops);

		expect(ops.update).toHaveBeenCalledTimes(1);
		expect(ops.update).toHaveBeenCalledWith(
			'role',
			'/roles',
			'montada_public',
			{ is_active: true },
			{ space: 'management' }
		);
		expect(order).toEqual(['role', 'settings']);
		// the forum admin's own session never writes the role
		expect(roleWrites()).toEqual([]);
		expect(settingsWrites()).toHaveLength(1);
		expect(settingsWrites()[0][3].payload.body.access.require_login_to_read).toBe(false);
		expect(touchesAnonymous()).toBe(false);
	});

	it('without ops is refused before any write', async () => {
		await expect(setRequireLogin(false)).rejects.toThrow('customize.err_elevation_required');
		expect(writes()).toEqual([]);
		expect(ops.update).not.toHaveBeenCalled();
	});

	it('leaves the settings alone when the role update fails', async () => {
		ops.update.mockRejectedValue(new Error('no update access'));
		await expect(setRequireLogin(false, ops)).rejects.toThrow('no update access');
		expect(settingsWrites()).toEqual([]);
	});
});

describe('elevatedErrorKey', () => {
	const err = (code: number, type = 'auth') => new E.DmartError('English', code, type);

	it.each([
		[err(115), 'customize.err_otp_needed'],
		[err(10), 'customize.err_elevated_credentials'],
		[err(13), 'customize.err_elevated_credentials'],
		[err(110), 'customize.err_elevated_locked'],
		[err(307), 'customize.err_otp_invalid'],
		[err(308), 'customize.err_otp_invalid'],
		[err(0, 'not_global_admin'), 'roles.err_not_global_admin'],
		[err(0, 'session_closed'), 'roles.err_session_closed']
	])('maps %# to %s', (e, key) => {
		expect(elevatedErrorKey(e)).toBe(key);
	});

	it('is null for anything else', () => {
		expect(elevatedErrorKey(err(500))).toBeNull();
		expect(elevatedErrorKey(new Error('x'))).toBeNull();
		expect(elevatedErrorKey('x')).toBeNull();
	});

	it('adminErrorKey accepts roles.* keys', () => {
		expect(adminErrorKey(new Error('roles.err_session_closed'))).toBe('roles.err_session_closed');
	});
});

describe('promptAfterError', () => {
	const err = (code: number, type = 'auth') => new E.DmartError('English', code, type);

	it.each([115, 307, 308])('sign-in code %i leads to the code field', (code) => {
		expect(promptAfterError(err(code), 'signin').step).toBe('code');
	});

	it('115 asks for the code with the matching message, 307 reports it as invalid', () => {
		expect(promptAfterError(err(115), 'signin')).toEqual({
			step: 'code',
			key: 'customize.err_otp_needed'
		});
		expect(promptAfterError(err(307), 'signin').key).toBe('customize.err_otp_invalid');
	});

	it('other sign-in refusals lead back to the sign-in fields', () => {
		expect(promptAfterError(err(10), 'signin')).toEqual({
			step: 'signin',
			key: 'customize.err_elevated_credentials'
		});
		expect(promptAfterError(err(0, 'not_global_admin'), 'signin').step).toBe('signin');
	});

	it('session_closed while running goes back to the sign-in fields', () => {
		expect(promptAfterError(err(0, 'session_closed'), 'run')).toEqual({
			step: 'signin',
			key: 'roles.err_session_closed'
		});
		expect(promptAfterError(err(0, 'session_closed'), 'signin').step).toBe('signin');
	});

	it('another run failure offers Try again', () => {
		expect(promptAfterError(err(500), 'run')).toEqual({ step: 'retry', key: null });
		expect(promptAfterError(new Error('Network'), 'run').step).toBe('retry');
		// a sign-in code during a run is not a code request
		expect(promptAfterError(err(115), 'run').step).toBe('retry');
	});

	it('an unknown sign-in failure goes back to the sign-in fields with no key', () => {
		expect(promptAfterError(new Error('Network'), 'signin')).toEqual({ step: 'signin', key: null });
	});
});

describe('setRequireLogin validates before switching the role', () => {
	const stored = (over: (s: ForumSettings) => void) =>
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
			if (!(rt === 'content' && sp === '/settings' && sn === 'forum')) return null;
			const s = settings();
			over(s);
			return { shortname: 'forum', payload: { body: s } };
		});

	it('ON: an invalid stored body refuses before the role is switched off', async () => {
		stored((s) => (s.features.reaction_kinds = ['Like!']));
		await expect(setRequireLogin(true)).rejects.toThrow('customize.err_reaction_kind');
		expect(writes()).toEqual([]);
	});

	it('ON: a stored custom kind from before reaction icons does not block it', async () => {
		stored((s) => {
			s.features.reaction_kinds = ['like', 'agree'];
			delete s.features.reaction_icons;
		});
		await setRequireLogin(true);
		expect(writes().length).toBeGreaterThan(0);
	});

	it('OFF: an invalid stored body refuses before the elevated ops are used', async () => {
		stored((s) => (s.theme.light.primary = 'color-mix(in srgb, red 50%, blue)'));
		await expect(setRequireLogin(false, ops)).rejects.toThrow('customize.err_color');
		expect(ops.update).not.toHaveBeenCalled();
		expect(writes()).toEqual([]);
	});
});

describe('schemaRefused', () => {
	it("is true for dmart's schema refusal", () => {
		expect(
			schemaRefused(new E.DmartError('payload failed schema validation: home', 0, 'request'))
		).toBe(true);
	});
	it('is false for other dmart errors, plain errors and non-errors', () => {
		expect(schemaRefused(new E.DmartError('Network Error'))).toBe(false);
		expect(schemaRefused(new Error('payload failed schema validation'))).toBe(false);
		expect(schemaRefused(undefined)).toBe(false);
	});
});

describe('saveSettings', () => {
	it('updates /settings/forum with the whole body', async () => {
		const next = settings();
		next.tagline = { en: 'Hello' };
		await saveSettings(next);
		expect(c.update).toHaveBeenCalledWith('content', '/settings', 'forum', {
			payload: {
				content_type: 'json',
				schema_shortname: 'forum_settings',
				body: { ...next, applied_none: [] }
			}
		});
	});

	it('stores the roles applied with no categories in applied_none (dmart 1.7.14+ leaves {} out)', async () => {
		const next = settings();
		const role = { key: 'r11111111', name: { en: 'A' }, description: {}, powers: {} };
		next.custom_roles = [
			{ ...role, applied: {} },
			{ ...role, key: 'r22222222', applied: null },
			{ ...role, key: 'r33333333', powers: { a: 'read' }, applied: { a: 'read' } }
		];
		await saveSettings(next);
		expect(c.update.mock.calls[0][3].payload.body.applied_none).toEqual(['r11111111']);
	});

	it('refuses theme tokens that are not plain CSS colors (no CSS injection)', async () => {
		const next = settings();
		next.theme.light.primary = '#fff;}body{background:url(https://evil.example/x)';
		await expect(saveSettings(next)).rejects.toThrow('customize.err_color');
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('validateSettings', () => {
	it('accepts the defaults and every preset-style color form', () => {
		const s = settings();
		s.theme.dark.border = 'oklch(1 0 0 / 10%)';
		s.theme.light.ring = 'rgb(3 105 161)';
		expect(validateSettings(s)).toEqual([]);
	});

	it('refuses a file setting a save would store badly, and takes none', () => {
		const s = settings();
		expect(s.features.files).toBeUndefined();
		s.features.files = { on: true, kinds: [], max_mb: 0, who: 'members' };
		expect(validateSettings(s)).toEqual(
			expect.arrayContaining(['attachfiles.err_no_kinds', 'attachfiles.err_max_mb'])
		);
		s.features.files = { on: true, kinds: ['pdf'], max_mb: 20, who: 'trusted' };
		expect(validateSettings(s)).toEqual([]);
	});

	it('refuses a ladder of ranks a save would store badly', () => {
		const s = settings();
		s.ranks = { on: true, ladder: [] };
		expect(validateSettings(s)).toContain('ranks.err_empty');
		s.ranks = { on: true, ladder: [{ name: { en: 'New' }, min: 0 }] };
		expect(validateSettings(s)).toEqual([]);
		s.ranks = { on: false, ladder: [{ name: {}, min: -1 }] };
		expect(validateSettings(s)).toEqual(
			expect.arrayContaining(['ranks.err_name', 'ranks.err_min'])
		);
	});

	it('flags a missing name, bad reaction kinds and an unknown font', () => {
		const s = settings();
		s.name = { en: '', ar: '' };
		s.features.reaction_kinds = ['like', '👍', 'like'];
		s.theme.font = 'comic' as never;
		const errs = validateSettings(s);
		expect(errs).toContain('customize.err_name_required');
		expect(errs).toContain('customize.err_reaction_kind');
		expect(errs).toContain('customize.err_font');
	});

	it('refuses a custom kind without a valid icon; a built-in kind may go without one', () => {
		const s = settings();
		s.features.reaction_kinds = ['like', 'agree'];
		s.features.helpful_kind = 'like';
		s.features.reaction_icons = {};
		expect(validateSettings(s)).toContain('customize.err_reaction_icon');
		s.features.reaction_icons = { agree: 'not-an-icon' };
		expect(validateSettings(s)).toContain('customize.err_reaction_icon');
		s.features.reaction_icons = { agree: 'rocket' };
		expect(validateSettings(s)).toEqual([]);
		s.features.reaction_icons = { like: 'nope', agree: 'rocket' };
		expect(validateSettings(s)).toContain('customize.err_reaction_icon');
	});

	it('refuses a stored reaction color off the palette; a missing one is fine', () => {
		const s = settings();
		s.features.reaction_colors = {};
		expect(validateSettings(s)).toEqual([]);
		s.features.reaction_colors = { like: 'plain', love: 'rose' };
		expect(validateSettings(s)).toEqual([]);
		s.features.reaction_colors = { love: '#ff0000' };
		expect(validateSettings(s)).toContain('customize.err_reaction_color');
	});

	it('refuses a helpful kind that is not a listed reaction, and accepts null', () => {
		const s = settings();
		s.features.helpful_kind = 'nope';
		expect(validateSettings(s)).toContain('customize.err_helpful_kind');
		s.features.helpful_kind = null;
		expect(validateSettings(s)).not.toContain('customize.err_helpful_kind');
		s.features.helpful_kind = 'laugh';
		expect(validateSettings(s)).not.toContain('customize.err_helpful_kind');
	});

	it('accepts each home view', () => {
		for (const view of ['latest', 'top', 'categories'] as const) {
			const s = settings();
			s.home.default_view = view;
			expect(validateSettings(s)).toEqual([]);
		}
	});

	it('refuses an unknown home view', () => {
		const s = settings();
		s.home.default_view = 'hot' as never;
		expect(validateSettings(s)).toEqual(['customize.err_home_view']);
	});

	it('requires at least one sign-in method', () => {
		const s = settings();
		s.auth = { password: false, otp: false };
		expect(validateSettings(s)).toContain('customize.err_auth_methods');
	});
});

describe('uploadBrandAsset', () => {
	it('uploads the logo as media attachment `logo` on /settings/forum', async () => {
		const file = new File(['x'], 'logo.png', { type: 'image/png' });
		await uploadBrandAsset('logo', file);
		expect(c.upload).toHaveBeenCalledWith('media', '/settings/forum', 'logo', file, {
			is_active: true
		});
	});

	it('uploads the favicon as `favicon`, accepting .ico', async () => {
		const file = new File(['x'], 'favicon.ico', { type: 'image/x-icon' });
		await uploadBrandAsset('favicon', file);
		expect(c.upload.mock.calls[0].slice(0, 3)).toEqual(['media', '/settings/forum', 'favicon']);
	});

	it('uploads the sign-in background as `auth_background`', async () => {
		const file = new File(['x'], 'hall.jpg', { type: 'image/jpeg' });
		await uploadBrandAsset('auth_background', file);
		expect(c.upload).toHaveBeenCalledWith('media', '/settings/forum', 'auth_background', file, {
			is_active: true
		});
	});

	it('refuses an attachment name that is not a brand asset', async () => {
		const file = new File(['x'], 'a.png', { type: 'image/png' });
		await expect(uploadBrandAsset('forum' as never, file)).rejects.toThrow(
			'customize.err_image_type'
		);
		expect(c.upload).not.toHaveBeenCalled();
	});

	it('refuses non-images and SVG (scriptable when opened directly)', async () => {
		for (const f of [
			new File(['x'], 'a.html', { type: 'text/html' }),
			new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' })
		]) {
			await expect(uploadBrandAsset('logo', f)).rejects.toThrow('customize.err_image_type');
		}
		expect(c.upload).not.toHaveBeenCalled();
	});
});

describe('checkAppIcon and the app icon upload', () => {
	/** The browser's decoder, answering `width`×`height` (or failing). */
	const decodes = (width: number, height: number) => {
		const close = vi.fn();
		const decode = vi.fn(async () => ({ width, height, close }));
		vi.stubGlobal('createImageBitmap', decode);
		return { decode, close };
	};
	const icon = (type = 'image/png') => new File(['x'], 'icon.png', { type });

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('takes a square PNG or WebP of at least 192', async () => {
		const { decode, close } = decodes(192, 192);
		await expect(checkAppIcon(icon())).resolves.toBeUndefined();
		await expect(checkAppIcon(icon('image/webp'))).resolves.toBeUndefined();
		expect(decode).toHaveBeenCalledTimes(2);
		expect(close).toHaveBeenCalledTimes(2);
	});

	it('refuses a small or a wide image', async () => {
		decodes(191, 191);
		await expect(checkAppIcon(icon())).rejects.toThrow('customize.err_app_icon_size');
		decodes(512, 256);
		await expect(checkAppIcon(icon())).rejects.toThrow('customize.err_app_icon_size');
	});

	it('refuses other types without decoding them, and what does not decode', async () => {
		const { decode } = decodes(512, 512);
		for (const type of ['image/jpeg', 'image/gif', 'image/svg+xml', '']) {
			await expect(checkAppIcon(icon(type))).rejects.toThrow('customize.err_app_icon_type');
		}
		expect(decode).not.toHaveBeenCalled();
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => {
				throw new DOMException('bad', 'InvalidStateError');
			})
		);
		await expect(checkAppIcon(icon())).rejects.toThrow('customize.err_app_icon_type');
	});

	it('uploads the app icon as `app_icon` once it passes, and not otherwise', async () => {
		decodes(100, 50);
		await expect(uploadBrandAsset('app_icon', icon())).rejects.toThrow(
			'customize.err_app_icon_size'
		);
		expect(c.upload).not.toHaveBeenCalled();
		decodes(512, 512);
		const file = icon();
		await uploadBrandAsset('app_icon', file);
		expect(c.upload).toHaveBeenCalledWith('media', '/settings/forum', 'app_icon', file, {
			is_active: true
		});
	});

	it('does not decode the other brand assets', async () => {
		const { decode } = decodes(10, 10);
		await uploadBrandAsset('logo', new File(['x'], 'logo.png', { type: 'image/png' }));
		expect(decode).not.toHaveBeenCalled();
		expect(c.upload).toHaveBeenCalledTimes(1);
	});
});

describe('removeBrandAsset', () => {
	it('deletes the media attachment `auth_background` of /settings/forum', async () => {
		c.remove.mockResolvedValue(undefined);
		await removeBrandAsset('auth_background');
		expect(c.remove).toHaveBeenCalledWith('media', '/settings/forum', 'auth_background');
		expect(settingsWrites()).toHaveLength(0);
	});

	it('refuses an attachment name that is not a brand asset', async () => {
		await expect(removeBrandAsset('forum' as never)).rejects.toThrow('customize.err_image_type');
		expect(c.remove).not.toHaveBeenCalled();
	});
});

describe('homeTopRefused', () => {
	const refusal = () => new E.DmartError('payload failed schema validation: home', 0, 'request');
	it('is true for a schema refusal while saving Top', () => {
		expect(homeTopRefused('top', refusal())).toBe(true);
	});
	it('is false for the other home pages, whatever the refusal', () => {
		expect(homeTopRefused('latest', refusal())).toBe(false);
		expect(homeTopRefused('categories', refusal())).toBe(false);
	});
	it('is false for any other error while saving Top', () => {
		expect(homeTopRefused('top', new E.DmartError('Network Error'))).toBe(false);
	});
});

describe('validateSettings (layout and sections)', () => {
	it('refuses an unknown layout', () => {
		expect(validateSettings({ ...settings(), layout: 'bogus' as never })).toContain(
			'customize.err_layout'
		);
	});
	it('refuses duplicate, nameless or badly keyed sections', () => {
		const dup = [
			{ key: 'a', name: { en: 'A' } },
			{ key: 'a', name: { en: 'B' } }
		];
		expect(validateSettings({ ...settings(), sections: dup })).toContain('customize.err_section');
		expect(validateSettings({ ...settings(), sections: [{ key: 'a', name: {} }] })).toContain(
			'customize.err_section'
		);
		expect(
			validateSettings({ ...settings(), sections: [{ key: 'A b', name: { en: 'A' } }] })
		).toContain('customize.err_section');
	});
	it('accepts the defaults and named unique sections', () => {
		expect(validateSettings(settings())).toEqual([]);
		expect(
			validateSettings({ ...settings(), sections: [{ key: 'help', name: { en: 'Help' } }] })
		).toEqual([]);
	});
});

describe('validateSettings (malformed sections)', () => {
	const withSections = (sections: unknown[]) =>
		validateSettings({ ...settings(), sections: sections as ForumSettings['sections'] });

	it('refuses a null entry instead of throwing', () => {
		expect(withSections([null])).toContain('customize.err_section');
	});
	it('refuses a section without a key ("undefined" is no key)', () => {
		expect(withSections([{ name: { en: 'A' } }])).toContain('customize.err_section');
	});
	it('refuses a key that is not a string, even one that reads as a valid key', () => {
		expect(withSections([{ key: 5, name: { en: 'A' } }])).toContain('customize.err_section');
	});
	it('refuses a name with no text in any language', () => {
		expect(withSections([{ key: 'a', name: { en: '  ', ar: '' } }])).toContain(
			'customize.err_section'
		);
	});
	it('accepts whatever normalizeSettings keeps, however bad the stored sections', () => {
		const stored = normalizeSettings({
			name: { en: 'F' },
			sections: [
				null,
				{ name: { en: 'No key' } },
				{ key: 5, name: { en: 'Number' } },
				{ key: 'Bad key', name: { en: 'Pattern' } },
				{ key: 'help', name: { en: 'Help' } },
				{ key: 'help', name: { en: 'Twice' } },
				{ key: 'blank', name: { en: ' ' } },
				{ key: 'cafe', name: { ar: 'المقهى' } }
			]
		} as never);
		expect(stored.sections.map((s) => s.key)).toEqual(['help', 'cafe']);
		expect(withSections(stored.sections)).toEqual([]);
	});
});

describe('adding and removing reaction kinds (Admin › Settings)', () => {
	const features = () => settings().features;

	it('adds a custom kind, trimmed and lowercased, with the icon picked for it', () => {
		const next = withReactionKind(features(), ' Agree ', 'rocket');
		if ('error' in next) throw new Error(next.error);
		expect(next.reaction_kinds).toEqual(['like', 'love', 'laugh', 'insightful', 'agree']);
		expect(next.reaction_icons?.agree).toBe('rocket');
	});

	it('refuses a custom kind without an icon, or with one off the list', () => {
		expect(withReactionKind(features(), 'agree', '')).toEqual({
			error: 'customize.err_reaction_icon'
		});
		expect(withReactionKind(features(), 'agree', 'not-an-icon')).toEqual({
			error: 'customize.err_reaction_icon'
		});
	});

	it('refuses a kind that is not an identifier', () => {
		expect(withReactionKind(features(), 'Like!', 'rocket')).toEqual({
			error: 'customize.err_reaction_kind'
		});
	});

	it('adds a built-in kind without an icon, with its default one', () => {
		const next = withReactionKind(features(), 'wow', '');
		if ('error' in next) throw new Error(next.error);
		expect(next.reaction_kinds.at(-1)).toBe('wow');
		expect(next.reaction_icons?.wow).toBe('sparkles');
	});

	it('gives a listed custom kind its new icon without listing it twice', () => {
		const once = withReactionKind(features(), 'agree', 'rocket');
		if ('error' in once) throw new Error(once.error);
		const twice = withReactionKind(once, 'agree', 'gem');
		if ('error' in twice) throw new Error(twice.error);
		expect(twice.reaction_kinds.filter((k) => k === 'agree')).toHaveLength(1);
		expect(twice.reaction_icons?.agree).toBe('gem');
	});

	it('removes a kind with its icon, and re-picks the helpful kind when it was that one', () => {
		const added = withReactionKind(features(), 'agree', 'rocket');
		if ('error' in added) throw new Error(added.error);
		const next = withoutReactionKind({ ...added, helpful_kind: 'agree' }, 'agree');
		expect(next.reaction_kinds).not.toContain('agree');
		expect(next.reaction_icons).not.toHaveProperty('agree');
		expect(next.helpful_kind).toBe('insightful');
	});

	it('leaves the features it was given unchanged', () => {
		const f = features();
		const before = JSON.stringify(f);
		withReactionKind(f, 'agree', 'rocket', 'teal');
		withoutReactionKind(f, 'like');
		withReactionColor(f, 'like', 'rose');
		expect(JSON.stringify(f)).toBe(before);
	});
});

describe('reaction kind colors (Admin › Settings)', () => {
	const features = () => settings().features;

	it('adds a custom kind with the color picked for it, plain when none was', () => {
		const picked = withReactionKind(features(), 'agree', 'rocket', 'teal');
		if ('error' in picked) throw new Error(picked.error);
		expect(picked.reaction_colors?.agree).toBe('teal');
		const none = withReactionKind(features(), 'agree', 'rocket');
		if ('error' in none) throw new Error(none.error);
		expect(none.reaction_colors?.agree).toBe('plain');
	});

	it('lists a built-in kind with its default color (an untouched color picker sends "")', () => {
		const next = withReactionKind(features(), 'wow', '');
		if ('error' in next) throw new Error(next.error);
		expect(next.reaction_colors?.wow).toBe('violet');
		const typed = withReactionKind(features(), 'wow', '', '');
		if ('error' in typed) throw new Error(typed.error);
		expect(typed.reaction_colors?.wow).toBe('violet');
		const plain = withReactionKind(features(), 'wow', '', 'plain');
		if ('error' in plain) throw new Error(plain.error);
		expect(plain.reaction_colors?.wow).toBe('plain');
	});

	it('keeps a listed kind’s color when only its icon changes', () => {
		const once = withReactionKind(features(), 'agree', 'rocket', 'teal');
		if ('error' in once) throw new Error(once.error);
		const twice = withReactionKind(once, 'agree', 'gem');
		if ('error' in twice) throw new Error(twice.error);
		expect(twice.reaction_colors?.agree).toBe('teal');
	});

	it('sets a listed kind’s color, built-ins included, and ignores colors off the palette', () => {
		const f = features();
		expect(withReactionColor(f, 'like', 'rose').reaction_colors?.like).toBe('rose');
		expect(withReactionColor(f, 'like', 'plain').reaction_colors?.like).toBe('plain');
		expect(withReactionColor(f, 'like', '#ff0000')).toBe(f);
		expect(withReactionColor(f, 'wow', 'rose')).toBe(f);
	});

	it('removes a kind with its color', () => {
		const added = withReactionKind(features(), 'agree', 'rocket', 'teal');
		if ('error' in added) throw new Error(added.error);
		expect(withoutReactionKind(added, 'agree').reaction_colors).not.toHaveProperty('agree');
	});
});
