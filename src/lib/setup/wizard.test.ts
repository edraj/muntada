import { describe, it, expect, vi, beforeEach } from 'vitest';
import { starterCategories } from '$lib/model/defaults';
import { THEME_PRESETS } from '$lib/theme/presets';

type OnStep = (id: string, state: string, err?: Error) => void;
type OnProgress = { onProgress?: (done: number, total: number) => void };

const h = vi.hoisted(() => ({
	client: {
		login: vi.fn(),
		loginInMemory: vi.fn<(...a: unknown[]) => Promise<string>>(async () => 'admin-tok'),
		loginBy: vi.fn(),
		otpRequest: vi.fn(),
		createUser: vi.fn(),
		createUserDetached: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {}),
		checkExisting: vi.fn(),
		passwordResetConfirm: vi.fn(),
		setToken: vi.fn(),
		getEntry: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => null),
		update: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {}),
		upload: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({})),
		activePlugins: vi.fn<() => Promise<string[]>>(async () => []),
		montadaStatus: vi.fn<() => Promise<unknown>>(async () => null),
		selfOps: { self: true }
	},
	roles: {
		repairRoles: vi.fn<(...a: unknown[]) => Promise<{ failed: string[]; enforceOff: boolean }>>(
			async () => ({ failed: [], enforceOff: false })
		)
	},
	updateSettings: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({})),
	bookkeeping: {
		reapplyAll: vi.fn<(o?: OnProgress) => Promise<{ failed: string[] }>>(async () => ({
			failed: []
		})),
		markStale: vi.fn<() => Promise<void>>(async () => {}),
		recalc: vi.fn<(users: string[], o?: OnProgress) => Promise<{ failed: string[] }>>(async () => ({
			failed: []
		}))
	},
	installer: {
		installSteps: vi.fn<(...a: unknown[]) => { id: string; labelKey: string }[]>(() => [
			{ id: 'space', labelKey: 'setup.install.space' },
			{ id: 'folders', labelKey: 'setup.install.folders' },
			{ id: 'roles', labelKey: 'setup.install.roles' }
		]),
		runInstall: vi.fn<(i: unknown, onStep: OnStep) => Promise<void>>(async () => {}),
		updateInput: vi.fn<(space: string) => Promise<unknown>>(async (space) => ({
			space,
			settings: { stored: true },
			categories: []
		}))
	},
	session: { signOut: vi.fn(async () => {}), signIn: vi.fn() },
	forum: { load: vi.fn(async () => {}) }
}));

vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://d:8383', space: 'montada' })
}));
vi.mock('$lib/dmart/client', () => h.client);
vi.mock('$lib/forum/admin/settingsAdmin', async (orig) => ({
	...(await orig<object>()),
	updateSettings: h.updateSettings
}));
vi.mock('$lib/forum/admin/bookkeeping', () => h.bookkeeping);
vi.mock('$lib/forum/admin/customRoles', () => h.roles);
vi.mock('$lib/setup/installer', () => h.installer);
vi.mock('./installer', () => h.installer);
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));
vi.mock('$lib/state/forum.svelte', () => ({ forum: h.forum }));
vi.mock('$lib/forum/profiles', () => ({ ensureOwnProfile: vi.fn() }));

import { createWizard, CUSTOM_ROLES_STEP, REAPPLY_STEP } from './wizard.svelte';
import { validateCategory } from '$lib/forum/admin/categoriesAdmin';

const allGood: (i: unknown, onStep: OnStep) => Promise<void> = async (_i, onStep) => {
	for (const [id, state] of [
		['space', 'created'],
		['folders', 'exists'],
		['roles', 'updated']
	]) {
		onStep(id, 'running');
		onStep(id, state);
	}
};

/** A wizard signed in and with valid basics, standing on `step`. */
async function at(step: 1 | 2 | 3 | 4) {
	const w = createWizard();
	if (step === 1) return w;
	await w.signIn('dmart', 'pw');
	w.next();
	if (step === 2) return w;
	w.basics.name.en = 'Montada';
	w.next();
	if (step === 3) return w;
	w.next();
	return w;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.installer.runInstall.mockImplementation(allGood);
	h.client.loginInMemory.mockImplementation(async () => 'admin-tok');
	h.client.getEntry.mockImplementation(async () => null);
	h.client.createUserDetached.mockImplementation(async () => {});
	h.bookkeeping.reapplyAll.mockImplementation(async () => ({ failed: [] }));
	h.bookkeeping.markStale.mockImplementation(async () => {});
	h.bookkeeping.recalc.mockImplementation(async () => ({ failed: [] }));
	h.roles.repairRoles.mockImplementation(async () => ({ failed: [], enforceOff: false }));
});

describe('step 1: global admin sign-in', () => {
	it('cannot continue until signed in; the token stays in memory only', async () => {
		const w = createWizard();
		expect(w.step).toBe(1);
		expect(w.canNext).toBe(false);
		w.next();
		expect(w.step).toBe(1);

		await w.signIn('dmart', 'pw');
		// no dmart auth cookie, no localStorage: the admin token lives in memory only
		expect(h.client.loginInMemory).toHaveBeenCalledWith('dmart', 'pw', undefined);
		expect(h.client.login).not.toHaveBeenCalled();
		expect(h.client.setToken).toHaveBeenCalledWith('admin-tok');
		expect(h.session.signIn).not.toHaveBeenCalled();
		expect(localStorage.getItem('montada.token')).toBeNull();
		expect(w.admin).toBe('dmart');
		expect(w.canNext).toBe(true);
	});

	it('asks for a code when dmart answers OTP_NEEDED, then sends it', async () => {
		const w = createWizard();
		h.client.loginInMemory.mockRejectedValueOnce(
			Object.assign(new Error('otp needed'), { name: 'DmartError', code: 115, type: 'auth' })
		);
		await w.signIn('dmart', 'pw');
		expect(w.needsCode).toBe(true);
		expect(w.admin).toBeNull();
		await w.signIn('dmart', 'pw', '123456');
		expect(h.client.loginInMemory).toHaveBeenLastCalledWith('dmart', 'pw', '123456');
		expect(w.admin).toBe('dmart');
	});

	it('a refused sign-in shows an error and stays on step 1', async () => {
		const w = createWizard();
		h.client.loginInMemory.mockRejectedValueOnce(
			Object.assign(new Error('Invalid username or password'), {
				name: 'DmartError',
				code: 10,
				type: 'auth'
			})
		);
		await w.signIn('dmart', 'nope');
		expect(w.error?.key).toBe('auth.error_credentials');
		expect(w.canNext).toBe(false);
	});
});

describe('step 2: basics', () => {
	it('canNext is false while both names are empty', async () => {
		const w = await at(2);
		expect(w.step).toBe(2);
		expect(w.basics.name).toEqual({ en: '', ar: '' });
		expect(w.canNext).toBe(false);
		w.next();
		expect(w.step).toBe(2);

		w.basics.name.en = '   ';
		expect(w.canNext).toBe(false);
		w.basics.name.ar = 'منتدى';
		expect(w.canNext).toBe(true);
	});

	it('needs a known preset', async () => {
		const w = await at(2);
		w.basics.name.en = 'X';
		w.basics.preset = 'nope';
		expect(w.canNext).toBe(false);
		w.basics.preset = 'forest';
		expect(w.canNext).toBe(true);
	});
});

describe('step 3: starter categories', () => {
	it('starts with the starter categories', async () => {
		const w = await at(3);
		expect(w.step).toBe(3);
		expect(w.categories.map((c) => c.key)).toEqual(starterCategories().map((c) => c.key));
		expect(w.canNext).toBe(true);
	});

	it('cannot continue with zero categories', async () => {
		const w = await at(3);
		w.categories = [];
		expect(w.categoryCheck).toBe('empty');
		expect(w.canNext).toBe(false);
		w.next();
		expect(w.step).toBe(3);
	});

	it('cannot continue with duplicate keys', async () => {
		const w = await at(3);
		w.categories[1].key = 'general';
		expect(w.categoryCheck).toBe('duplicate');
		expect(w.canNext).toBe(false);
		w.categories[1].key = 'news';
		expect(w.canNext).toBe(true);
	});

	it('refuses the reserved keys auto and new in any case', async () => {
		const w = await at(3);
		for (const key of ['auto', 'AUTO', 'Auto', 'new', 'New']) {
			w.categories[2].key = key;
			expect(w.categoryCheck, key).toBe('reserved_key');
			expect(w.canNext, key).toBe(false);
			w.next();
			expect(w.step).toBe(3);
		}
		w.categories[2].key = 'auto_qa';
		expect(w.categoryCheck).toBe('ok');
		expect(w.canNext).toBe(true);
	});

	it('refuses a key with two underscores in a row', async () => {
		const w = await at(3);
		w.categories[0].key = 'a__b';
		expect(w.categoryCheck).toBe('underscores');
		expect(w.canNext).toBe(false);
		w.categories[0].key = 'a_b';
		expect(w.categoryCheck).toBe('ok');
	});

	it('rejects invalid keys and nameless categories; add and remove work', async () => {
		const w = await at(3);
		w.categories[0].key = 'a b';
		expect(w.categoryCheck).toBe('invalid_key');
		w.categories[0].key = 'general';
		w.addCategory();
		expect(w.categories).toHaveLength(4);
		expect(w.categoryCheck).not.toBe('ok');
		w.categories[3].key = 'off_topic';
		w.categories[3].name.ar = 'متفرقات';
		expect(w.categoryCheck).toBe('ok');
		w.removeCategory(3);
		expect(w.categories).toHaveLength(3);
	});
});

describe('step 4: install', () => {
	it('maps runInstall progress into progress', async () => {
		const w = await at(4);
		expect(w.step).toBe(4);
		expect(w.progress).toEqual({ space: 'pending', folders: 'pending', roles: 'pending' });
		expect(w.canNext).toBe(false);

		let seenMidway: Record<string, string> = {};
		h.installer.runInstall.mockImplementationOnce(async (i, onStep) => {
			onStep('space', 'running');
			seenMidway = { ...w.progress };
			await allGood(i, onStep);
		});
		await w.install();
		expect(seenMidway).toEqual({ space: 'running', folders: 'pending', roles: 'pending' });
		expect(w.progress).toEqual({ space: 'created', folders: 'exists', roles: 'updated' });
		expect(w.installed).toBe(true);
		expect(w.canNext).toBe(true);
	});

	it('installs what the wizard collected', async () => {
		const w = await at(2);
		w.basics.name = { en: 'Club', ar: 'النادي' };
		w.basics.locale = 'en';
		w.basics.preset = 'sand';
		w.next();
		w.categories[2].name.en = 'Questions';
		w.next();
		await w.install();
		const input = h.installer.runInstall.mock.calls[0][0] as {
			space: string;
			settings: {
				name: object;
				default_locale: string;
				theme: { preset: string; light: { primary: string }; font: string };
			};
			categories: { key: string; order: number; name: { en?: string } }[];
			profileFor?: { user: string };
		};
		expect(input.space).toBe('montada');
		expect(input.settings.name).toEqual({ en: 'Club', ar: 'النادي' });
		expect(input.settings.default_locale).toBe('en');
		expect(input.settings.theme.preset).toBe('sand');
		expect(input.settings.theme.light.primary).toBe(THEME_PRESETS.sand.light.primary);
		expect(input.settings.theme.font).toBe(THEME_PRESETS.sand.font);
		expect(input.categories.map((c) => c.order)).toEqual([1, 2, 3]);
		expect(input.categories[2].name.en).toBe('Questions');
		expect(input.profileFor?.user).toBe('dmart');
	});

	it('a failed step is shown, and a retry runs the install again', async () => {
		const w = await at(4);
		h.installer.runInstall.mockImplementationOnce(async (_i, onStep) => {
			onStep('space', 'running');
			onStep('space', 'exists');
			onStep('folders', 'running');
			const e = new Error('permission denied');
			onStep('folders', 'failed', e);
			throw e;
		});
		await w.install();
		expect(w.progress).toEqual({ space: 'exists', folders: 'failed', roles: 'pending' });
		expect(w.stepErrors.folders).toBe('permission denied');
		expect(w.installed).toBe(false);
		expect(w.canNext).toBe(false);

		await w.install();
		expect(h.installer.runInstall).toHaveBeenCalledTimes(2);
		expect(w.progress).toEqual({ space: 'created', folders: 'exists', roles: 'updated' });
		expect(w.stepErrors).toEqual({});
		expect(w.installed).toBe(true);
	});

	it('uploads the logo as the settings attachment after the steps', async () => {
		const w = await at(2);
		w.basics.name.en = 'X';
		const logo = new File(['png'], 'logo.png', { type: 'image/png' });
		w.basics.logo = logo;
		w.next();
		w.next();
		await w.install();
		expect(h.client.upload).toHaveBeenCalledWith('media', '/settings/forum', 'logo', logo, {
			is_active: true
		});
		expect(w.progress.logo).toBe('created');
		expect(w.installed).toBe(true);
	});

	it('cannot go back to edit once installed', async () => {
		const w = await at(4);
		await w.install();
		w.next();
		expect(w.step).toBe(5);
		w.back();
		expect(w.step).toBe(5);
		w.next();
		expect(w.step).toBe(6);
		w.back();
		expect(w.step).toBe(5);
	});
});

describe('step 6: make forum admin, then sign the global admin out', () => {
	it('grants the forum admin roles, keeping unrelated roles', async () => {
		const w = await at(4);
		await w.install();
		w.next();
		w.next();
		h.client.getEntry.mockResolvedValueOnce({ roles: ['montada_member', 'shop_viewer'] });
		await w.makeAdmin(' alice ');
		expect(h.client.getEntry).toHaveBeenCalledWith('user', 'users', 'alice', {
			space: 'management'
		});
		expect(h.client.update).toHaveBeenCalledWith(
			'user',
			'users',
			'alice',
			{ roles: ['shop_viewer', 'montada_member', 'montada_moderator', 'montada_admin'] },
			{ space: 'management' }
		);
	});

	it('refuses an unknown user', async () => {
		const w = await at(4);
		await w.install();
		await expect(w.makeAdmin('ghost')).rejects.toThrow();
		await expect(w.makeAdmin('a b')).rejects.toThrow();
		await expect(w.makeAdmin('Auto')).rejects.toThrow();
		expect(h.client.update).not.toHaveBeenCalled();
	});

	it('finish signs the global admin out and reloads the forum', async () => {
		const w = await at(4);
		await w.install();
		await w.finish();
		expect(h.session.signOut).toHaveBeenCalledTimes(1);
		expect(h.forum.load).toHaveBeenCalled();
		w.dispose();
		expect(h.session.signOut).toHaveBeenCalledTimes(1);
	});

	it('leaving the wizard signed in signs the admin out', async () => {
		const w = await at(2);
		w.dispose();
		expect(h.session.signOut).toHaveBeenCalledTimes(1);
		const fresh = createWizard();
		fresh.dispose();
		expect(h.session.signOut).toHaveBeenCalledTimes(1);
	});
});

describe('step 3: category keys follow the back-office rule (review C-I3)', () => {
	it('refuses capitalised, Arabic and hyphenated keys, which the back office could never save', async () => {
		const w = await at(3);
		for (const key of ['General', 'عام', 'Q_A', 'news-feed', 'x'.repeat(65)]) {
			w.categories[0].key = key;
			expect(w.categoryCheck, key).toBe('invalid_key');
			expect(w.canNext, key).toBe(false);
		}
		w.categories[0].key = 'general_2';
		expect(w.categoryCheck).toBe('ok');
		expect(w.canNext).toBe(true);
	});

	it('every category the wizard accepts is one the back office can save again', async () => {
		const w = await at(3);
		expect(w.categoryCheck).toBe('ok');
		for (const c of w.categories) {
			const others = w.categories.filter((o) => o !== c);
			expect(
				validateCategory(c, others, ['discussion', 'question', 'announcement']),
				c.key
			).toEqual([]);
		}
	});
});

describe('step 6: only a forum account can be made forum admin (review A-M3)', () => {
	async function signedIn() {
		const w = createWizard();
		await w.signIn('dmart', 'pw');
		return w;
	}

	it('refuses anonymous, in any case, without reading or writing', async () => {
		const w = await signedIn();
		for (const u of ['anonymous', 'Anonymous']) {
			await expect(w.makeAdmin(u)).rejects.toThrow('setup.admin_err_anonymous');
		}
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.update).not.toHaveBeenCalled();
	});

	it('refuses admin-type and bot accounts', async () => {
		const w = await signedIn();
		for (const type of ['admin', 'bot']) {
			h.client.getEntry.mockResolvedValueOnce({ type, roles: ['super_admin'] });
			await expect(w.makeAdmin('dmart'), type).rejects.toThrow('setup.admin_err_type');
		}
		expect(h.client.update).not.toHaveBeenCalled();
	});

	it('accepts web and mobile accounts', async () => {
		const w = await signedIn();
		h.client.getEntry.mockResolvedValueOnce({ type: 'mobile', roles: [] });
		await w.makeAdmin('sara');
		expect(h.client.update).toHaveBeenCalledWith(
			'user',
			'users',
			'sara',
			{ roles: ['montada_member', 'montada_moderator', 'montada_admin'] },
			{ space: 'management' }
		);
	});

	it('an unknown user is a translated error', async () => {
		const w = await signedIn();
		await expect(w.makeAdmin('ghost')).rejects.toThrow('setup.admin_err_not_found');
	});

	it('lets in an account the sign-up plugin locked (made on the spot while sign-up is closed)', async () => {
		const w = await signedIn();
		h.client.getEntry.mockResolvedValueOnce({
			type: 'web',
			roles: ['montada_member'],
			is_active: false,
			payload: { content_type: 'json', body: { signup_lock: { reason: 'closed', at: 1 } } }
		});
		await w.makeAdmin('owner');
		expect(h.client.update).toHaveBeenCalledWith(
			'user',
			'users',
			'owner',
			{
				roles: ['montada_member', 'montada_moderator', 'montada_admin'],
				is_active: true,
				payload: { content_type: 'json', body: { signup_lock: null } }
			},
			{ space: 'management' }
		);
		// a banned account (no mark) stays banned
		h.client.update.mockClear();
		h.client.getEntry.mockResolvedValueOnce({ type: 'web', roles: [], is_active: false });
		await w.makeAdmin('banned');
		expect(h.client.update.mock.calls[0][3]).toEqual({
			roles: ['montada_member', 'montada_moderator', 'montada_admin']
		});
	});
});

describe('step 6: create the forum admin account on the spot', () => {
	const details = {
		username: ' sara ',
		email: ' sara@example.com ',
		password: 'Secret123',
		code: ' 123456 '
	};

	it('signs the account up with the emailed code, outside this browser, then it can be made admin', async () => {
		const w = createWizard();
		await w.signIn('dmart', 'pw');
		await w.createAccount(details);
		expect(h.client.createUserDetached).toHaveBeenCalledWith('sara', {
			email: 'sara@example.com',
			email_otp: '123456',
			password: 'Secret123'
		});
		// never the client's own sign-up or sign-in: the global admin's session stays
		expect(h.client.createUser).not.toHaveBeenCalled();
		expect(h.client.login).not.toHaveBeenCalled();
		expect(h.session.signIn).not.toHaveBeenCalled();
		expect(h.client.setToken).toHaveBeenCalledTimes(1);
		h.client.getEntry.mockResolvedValueOnce({ type: 'web', roles: ['montada_member'] });
		await w.makeAdmin('sara');
		expect(h.client.update).toHaveBeenCalledWith(
			'user',
			'users',
			'sara',
			{ roles: ['montada_member', 'montada_moderator', 'montada_admin'] },
			{ space: 'management' }
		);
	});

	it('needs the global admin signed in, and a valid username', async () => {
		await expect(createWizard().createAccount(details)).rejects.toThrow('setup.admin_err_signin');
		const w = createWizard();
		await w.signIn('dmart', 'pw');
		for (const username of ['a b', 'Auto', '']) {
			await expect(w.createAccount({ ...details, username }), username).rejects.toThrow(
				'Invalid username'
			);
		}
		expect(h.client.createUserDetached).not.toHaveBeenCalled();
	});

	it("a closed sign-up is a translated error; a wrong code is dmart's", async () => {
		const w = createWizard();
		await w.signIn('dmart', 'pw');
		h.client.createUserDetached.mockRejectedValueOnce(
			Object.assign(new Error('Register API is disabled'), { code: 50 })
		);
		await expect(w.createAccount(details)).rejects.toThrow('setup.create_err_closed');
		const wrong = Object.assign(new Error('Invalid OTP'), { code: 50 });
		h.client.createUserDetached.mockRejectedValueOnce(wrong);
		await expect(w.createAccount(details)).rejects.toBe(wrong);
	});
});

describe('on an installed forum: update it (review C1), then make a forum admin (review C-I4)', () => {
	it('signs in, updates the forum with its stored settings, checks the plugin, then the admin step', async () => {
		h.client.activePlugins.mockResolvedValue([]);
		const w = createWizard({ mode: 'admin' });
		expect(w.steps).toEqual([1, 4, 6]);
		expect(w.canNext).toBe(false);
		await w.signIn('dmart', 'pw');
		w.next();
		expect(w.step).toBe(4);
		expect(w.canNext).toBe(false); // update first
		// the installer's steps, then the custom roles, then member tags' Re-apply
		expect(w.progress).toEqual({
			space: 'pending',
			folders: 'pending',
			roles: 'pending',
			[CUSTOM_ROLES_STEP]: 'pending',
			[REAPPLY_STEP]: 'pending'
		});
		expect(Object.keys(w.progress)).toEqual([
			'space',
			'folders',
			'roles',
			CUSTOM_ROLES_STEP,
			REAPPLY_STEP
		]);

		await w.update();
		expect(h.installer.updateInput).toHaveBeenCalledWith('montada');
		const [input] = h.installer.runInstall.mock.calls[0];
		expect(input).toEqual({ space: 'montada', settings: { stored: true }, categories: [] });
		expect(w.progress).toEqual({
			space: 'created',
			folders: 'exists',
			roles: 'updated',
			[CUSTOM_ROLES_STEP]: 'updated',
			[REAPPLY_STEP]: 'updated'
		});
		expect(w.installed).toBe(true);
		// then the plugin check, which stores features.follow_alerts
		expect(h.client.activePlugins).toHaveBeenCalled();
		expect(w.followAlerts).toBe(false);
		expect(h.updateSettings).toHaveBeenCalled();
		expect(w.canNext).toBe(true);

		// the install itself never runs in this mode
		await w.install();
		expect(h.installer.runInstall).toHaveBeenCalledTimes(1);
		w.next();
		expect(w.step).toBe(6);
		expect(w.canBack).toBe(false);
		w.back();
		expect(w.step).toBe(6);

		h.client.getEntry.mockResolvedValueOnce({ type: 'web', roles: ['montada_member'] });
		await w.makeAdmin('alice');
		expect(h.client.update).toHaveBeenCalledWith(
			'user',
			'users',
			'alice',
			{ roles: ['montada_member', 'montada_moderator', 'montada_admin'] },
			{ space: 'management' }
		);

		await w.finish();
		expect(h.session.signOut).toHaveBeenCalledTimes(1);
	});

	it('a failed update shows its step and can be retried, or skipped to make an admin', async () => {
		const w = createWizard({ mode: 'admin' });
		await w.signIn('dmart', 'pw');
		w.next();
		h.installer.runInstall.mockImplementationOnce(async (_i, onStep) => {
			onStep('space', 'running');
			onStep('space', 'exists');
			onStep('folders', 'running');
			const err = new Error('forbidden');
			onStep('folders', 'failed', err);
			throw err;
		});
		await w.update();
		expect(w.installed).toBe(false);
		expect(w.progress.folders).toBe('failed');
		expect(w.stepErrors.folders).toBe('forbidden');
		expect(w.error?.key).toBe('setup.update_failed');
		expect(w.canNext).toBe(true); // the admin step stays reachable

		await w.update();
		expect(w.installed).toBe(true);
		expect(w.error).toBeNull();
	});

	it('only runs in admin mode', async () => {
		const w = await at(4);
		await w.update();
		expect(h.installer.updateInput).not.toHaveBeenCalled();
	});

	it('the install wizard still walks every step', async () => {
		expect(createWizard().steps).toEqual([1, 2, 3, 4, 5, 6]);
	});
});

describe('Update forum re-applies member tags (member tags spec, "Out-of-date warning and Re-apply")', () => {
	async function updating() {
		const w = createWizard({ mode: 'admin' });
		await w.signIn('dmart', 'pw');
		w.next();
		return w;
	}

	it('runs Re-apply after the installer, with its progress, then checks the plugin', async () => {
		h.client.activePlugins.mockResolvedValue([]);
		const w = await updating();
		const seen: unknown[] = [];
		h.bookkeeping.reapplyAll.mockImplementationOnce(async (o) => {
			seen.push({ step: w.progress[REAPPLY_STEP], run: w.reapply, installed: w.installed });
			o?.onProgress?.(0, 2);
			o?.onProgress?.(1, 2);
			seen.push(w.reapply);
			o?.onProgress?.(2, 2);
			return { failed: [] };
		});
		await w.update();

		expect(h.bookkeeping.reapplyAll).toHaveBeenCalledTimes(1);
		const order = (f: { mock: { invocationCallOrder: number[] } }) => f.mock.invocationCallOrder[0];
		expect(order(h.installer.runInstall)).toBeLessThan(order(h.bookkeeping.reapplyAll));
		expect(order(h.bookkeeping.reapplyAll)).toBeLessThan(order(h.client.activePlugins));
		// running, still before "done", with "1 of 2" while it goes
		expect(seen).toEqual([
			{ step: 'running', run: { done: 0, total: 0 }, installed: false },
			{ done: 1, total: 2 }
		]);
		expect(w.reapply).toBeNull();
		expect(w.progress[REAPPLY_STEP]).toBe('updated');
		expect(w.reapplyFailed).toEqual([]);
		expect(w.installed).toBe(true);
		expect(h.bookkeeping.markStale).not.toHaveBeenCalled();
	});

	it('lists the people it could not update; the update still counts as done', async () => {
		const w = await updating();
		h.bookkeeping.reapplyAll.mockResolvedValueOnce({ failed: ['carol', 'dave'] });
		await w.update();
		expect(w.progress[REAPPLY_STEP]).toBe('failed');
		expect(w.reapplyFailed).toEqual(['carol', 'dave']);
		expect(w.error).toBeNull();
		expect(w.installed).toBe(true);
		expect(w.canNext).toBe(true);
		expect(h.client.activePlugins).toHaveBeenCalled();
		// (reapplyAll flags the status itself when people failed)
		expect(h.bookkeeping.markStale).not.toHaveBeenCalled();
	});

	it('a Re-apply that cannot start says why and flags member tags out of date', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const w = await updating();
		h.bookkeeping.reapplyAll.mockRejectedValueOnce(new Error('query refused'));
		await w.update();
		expect(w.progress[REAPPLY_STEP]).toBe('failed');
		expect(w.stepErrors[REAPPLY_STEP]).toBe('query refused');
		expect(w.reapplyFailed).toEqual([]);
		expect(h.bookkeeping.markStale).toHaveBeenCalledTimes(1);
		expect(w.installed).toBe(true);
		expect(w.reapply).toBeNull();
		error.mockRestore();
	});

	it('a failed flag write does not hide the Re-apply failure', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const w = await updating();
		h.bookkeeping.reapplyAll.mockRejectedValueOnce(new Error('offline'));
		h.bookkeeping.markStale.mockRejectedValueOnce(new Error('offline too'));
		await w.update();
		expect(w.stepErrors[REAPPLY_STEP]).toBe('offline');
		expect(w.installed).toBe(true);
		error.mockRestore();
	});

	it('a failed installer step skips Re-apply', async () => {
		const w = await updating();
		h.installer.runInstall.mockImplementationOnce(async (_i, onStep) => {
			const err = new Error('forbidden');
			onStep('space', 'failed', err);
			throw err;
		});
		await w.update();
		expect(h.bookkeeping.reapplyAll).not.toHaveBeenCalled();
		expect(w.progress[REAPPLY_STEP]).toBe('pending');
		expect(w.installed).toBe(false);
	});

	it('a second update starts from a clean slate', async () => {
		const w = await updating();
		h.installer.runInstall.mockImplementationOnce(async (_i, onStep) => {
			const err = new Error('forbidden');
			onStep('space', 'failed', err);
			throw err;
		});
		await w.update();
		h.bookkeeping.reapplyAll.mockResolvedValueOnce({ failed: ['carol'] });
		await w.update();
		expect(w.reapplyFailed).toEqual(['carol']);
		expect(w.stepErrors).toEqual({});
	});

	it('the first install does not re-apply (no one has a role or a tag yet)', async () => {
		const w = await at(4);
		expect(w.progress).not.toHaveProperty(REAPPLY_STEP);
		await w.install();
		expect(h.bookkeeping.reapplyAll).not.toHaveBeenCalled();
		expect(w.progress).not.toHaveProperty(REAPPLY_STEP);
	});
});

describe('the new forum admin gets their member tags at once (ruling R18)', () => {
	/** An installed forum, on the admin step. */
	async function installed() {
		const w = await at(4);
		await w.install();
		w.next();
		w.next();
		expect(w.step).toBe(6);
		return w;
	}

	it('recalculates the new admin right after the roles, with its progress', async () => {
		const w = await installed();
		h.client.getEntry.mockResolvedValueOnce({ type: 'web', roles: ['montada_member'] });
		const seen: unknown[] = [];
		h.bookkeeping.recalc.mockImplementationOnce(async (_users, o) => {
			seen.push(w.adminTags.run);
			o?.onProgress?.(0, 1);
			o?.onProgress?.(1, 1);
			seen.push(w.adminTags.run);
			return { failed: [] };
		});
		await w.makeAdmin('alice');

		expect(h.bookkeeping.recalc).toHaveBeenCalledTimes(1);
		expect(h.bookkeeping.recalc.mock.calls[0][0]).toEqual(['alice']);
		const order = (f: { mock: { invocationCallOrder: number[] } }) => f.mock.invocationCallOrder[0];
		expect(order(h.client.update)).toBeLessThan(order(h.bookkeeping.recalc));
		expect(seen).toEqual([
			{ done: 0, total: 0 },
			{ done: 1, total: 1 }
		]);
		expect(w.adminTags).toEqual({ run: null, failed: [] });
		expect(h.bookkeeping.markStale).not.toHaveBeenCalled();
	});

	it('an admin it could not update is listed, and the step goes on', async () => {
		const w = await installed();
		h.client.getEntry.mockResolvedValue({ type: 'web', roles: [] });
		h.bookkeeping.recalc.mockResolvedValueOnce({ failed: ['alice'] });
		await w.makeAdmin('alice');
		expect(w.adminTags.failed).toEqual(['alice']);
		expect(h.client.update).toHaveBeenCalledTimes(1);

		// another admin, then alice again: only who is still behind stays listed
		h.bookkeeping.recalc.mockResolvedValueOnce({ failed: ['bob'] });
		await w.makeAdmin('bob');
		expect(w.adminTags.failed).toEqual(['alice', 'bob']);
		await w.makeAdmin('alice');
		expect(w.adminTags.failed).toEqual(['bob']);
	});

	it('a run that cannot start lists the admin and flags member tags out of date', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const w = await installed();
		h.client.getEntry.mockResolvedValueOnce({ type: 'web', roles: [] });
		h.bookkeeping.recalc.mockRejectedValueOnce(new Error('offline'));
		await w.makeAdmin('alice');
		expect(w.adminTags).toEqual({ run: null, failed: ['alice'] });
		expect(h.bookkeeping.markStale).toHaveBeenCalledTimes(1);
		error.mockRestore();
	});

	it('runs on an updated forum too, but not before the forum is installed or updated', async () => {
		h.client.getEntry.mockResolvedValue({ type: 'web', roles: [] });
		// not installed yet: nothing to tag
		const fresh = createWizard();
		await fresh.signIn('dmart', 'pw');
		await fresh.makeAdmin('alice');
		expect(h.bookkeeping.recalc).not.toHaveBeenCalled();

		// an update that failed: the forum may have no member tags yet (Update re-applies later)
		const failed = createWizard({ mode: 'admin' });
		await failed.signIn('dmart', 'pw');
		failed.next();
		h.installer.runInstall.mockRejectedValueOnce(new Error('forbidden'));
		await failed.update();
		failed.next();
		await failed.makeAdmin('alice');
		expect(h.bookkeeping.recalc).not.toHaveBeenCalled();

		// an updated forum
		const updated = createWizard({ mode: 'admin' });
		await updated.signIn('dmart', 'pw');
		updated.next();
		await updated.update();
		updated.next();
		await updated.makeAdmin('alice');
		expect(h.bookkeeping.recalc).toHaveBeenCalledWith(['alice'], expect.anything());
	});
});

describe('checkPlugin', () => {
	const signedIn = async () => {
		const w = createWizard();
		await w.signIn('dmart', 'pw');
		return w;
	};
	const applied = async () => {
		const change = h.updateSettings.mock.calls[0][0] as (s: unknown) => { features: unknown };
		return change({ features: { other: 1 } }).features;
	};

	beforeEach(() => {
		h.client.activePlugins.mockReset();
		h.updateSettings.mockClear();
	});

	it('writes follow_alerts true when montada_follow is active', async () => {
		h.client.activePlugins.mockResolvedValue(['audit', 'montada_follow']);
		const w = await signedIn();
		await w.checkPlugin();
		expect(w.followAlerts).toBe(true);
		expect(await applied()).toEqual({ other: 1, follow_alerts: true });
	});

	it('writes false when montada_api says the plugins serve another space', async () => {
		h.client.activePlugins.mockResolvedValue(['montada_follow', 'montada_api']);
		h.client.montadaStatus.mockResolvedValueOnce({ space: 'elsewhere', plugins: {} });
		const w = await signedIn();
		await w.checkPlugin();
		expect(w.followAlerts).toBe(false);
		expect(await applied()).toEqual({ other: 1, follow_alerts: false });
	});

	it('writes false when it is absent', async () => {
		h.client.activePlugins.mockResolvedValue(['audit']);
		const w = await signedIn();
		await w.checkPlugin();
		expect(w.followAlerts).toBe(false);
		expect(await applied()).toEqual({ other: 1, follow_alerts: false });
	});

	it('does not keep the flag when it cannot be stored', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.client.activePlugins.mockResolvedValue(['montada_follow']);
		h.updateSettings.mockRejectedValueOnce(new Error('refused'));
		const w = await signedIn();
		await w.checkPlugin();
		expect(w.followAlerts).toBeNull();
		expect(w.pluginCheckFailed).toBe(true);
		warn.mockRestore();
	});

	it('does not touch the stored flag when the manifest cannot be read', async () => {
		h.client.activePlugins.mockRejectedValue(new Error('403'));
		const w = await signedIn();
		await w.checkPlugin();
		expect(w.followAlerts).toBeNull();
		expect(h.updateSettings).not.toHaveBeenCalled();
	});
});

describe('Update forum converges the custom roles (custom roles spec, "Permissions and installer")', () => {
	async function updating() {
		const w = createWizard({ mode: 'admin' });
		await w.signIn('dmart', 'pw');
		w.next();
		return w;
	}
	const order = (f: { mock: { invocationCallOrder: number[] } }) => f.mock.invocationCallOrder[0];

	it('Update forum runs the custom roles step after the installer and before Re-apply', async () => {
		const w = await updating();
		const seen: unknown[] = [];
		h.roles.repairRoles.mockImplementationOnce(async () => {
			seen.push(w.progress[CUSTOM_ROLES_STEP], w.progress[REAPPLY_STEP]);
			return { failed: [], enforceOff: false };
		});
		await w.update();
		// as the wizard's own global admin session
		expect(h.roles.repairRoles).toHaveBeenCalledWith(h.client.selfOps);
		expect(order(h.installer.runInstall)).toBeLessThan(order(h.roles.repairRoles));
		expect(order(h.roles.repairRoles)).toBeLessThan(order(h.bookkeeping.reapplyAll));
		expect(seen).toEqual(['running', 'pending']);
		expect(w.progress[CUSTOM_ROLES_STEP]).toBe('updated');
		expect(w.enforceOff).toBe(false);
		expect(w.installed).toBe(true);
	});

	it('a role it could not converge fails the update; running it again converges', async () => {
		const w = await updating();
		h.roles.repairRoles.mockResolvedValueOnce({ failed: ['rk3j9x2ab'], enforceOff: false });
		await w.update();
		expect(w.progress[CUSTOM_ROLES_STEP]).toBe('failed');
		expect(w.stepErrors[CUSTOM_ROLES_STEP]).toContain('rk3j9x2ab');
		expect(h.bookkeeping.reapplyAll).not.toHaveBeenCalled();
		expect(w.installed).toBe(false);
		expect(w.error?.key).toBe('setup.update_failed');

		await w.update();
		expect(w.progress[CUSTOM_ROLES_STEP]).toBe('updated');
		expect(w.installed).toBe(true);
		expect(w.error).toBeNull();
	});

	it('a step that cannot run fails the update with its error', async () => {
		const w = await updating();
		h.roles.repairRoles.mockRejectedValueOnce(new Error('roles.err_space_too_long'));
		await w.update();
		expect(w.progress[CUSTOM_ROLES_STEP]).toBe('failed');
		expect(w.stepErrors[CUSTOM_ROLES_STEP]).toBe('roles.err_space_too_long');
		expect(h.bookkeeping.reapplyAll).not.toHaveBeenCalled();
		expect(w.installed).toBe(false);
	});

	it('says when the server does not enforce folder content rules', async () => {
		const w = await updating();
		h.roles.repairRoles.mockResolvedValueOnce({ failed: [], enforceOff: true });
		await w.update();
		expect(w.enforceOff).toBe(true);
		expect(w.installed).toBe(true);
	});

	it('a failed installer step skips the custom roles', async () => {
		const w = await updating();
		h.installer.runInstall.mockImplementationOnce(async (_i, onStep) => {
			const err = new Error('forbidden');
			onStep('space', 'failed', err);
			throw err;
		});
		await w.update();
		expect(h.roles.repairRoles).not.toHaveBeenCalled();
		expect(w.progress[CUSTOM_ROLES_STEP]).toBe('pending');
	});

	it('the first install has no custom roles step (no role exists yet)', async () => {
		const w = await at(4);
		expect(w.progress).not.toHaveProperty(CUSTOM_ROLES_STEP);
		await w.install();
		expect(h.roles.repairRoles).not.toHaveBeenCalled();
	});
});
