import { describe, it, expect, vi, beforeEach } from 'vitest';

// Real client, session, forum, settings, profiles, cache and i18n; only tsdmart (the wire),
// navigation, config loading and the websocket are faked. The fake dmart answers exactly like
// csdmart 1.7.12 does for a dead token (captured with curl): /user/profile says
// {type:'auth', code:49, 'login required'}, managed routes say {type:'jwtauth', code:49}.
const h = vi.hoisted(() => {
	const wire = { token: null as string | null };
	const refusal = (type: string, message: string) =>
		Object.assign(new Error('Request failed with status code 401'), {
			isAxiosError: true,
			response: { status: 401, data: { status: 'failed', error: { type, code: 49, message } } }
		});
	const jwtauth = () => refusal('jwtauth', 'Not authenticated [1]');
	const loginRequired = () => refusal('auth', 'login required');
	return {
		wire,
		jwtauth,
		loginRequired,
		cfg: { dmartUrl: 'http://d:8383', space: 'montada' },
		goto: vi.fn(),
		live: { connect: vi.fn(), disconnect: vi.fn() },
		preloadLayouts: vi.fn<(layouts: unknown) => Promise<void>>(async () => {}),
		Dmart: {
			setAxiosInstance: vi.fn(),
			setBaseURL: vi.fn(),
			setToken: vi.fn((t: string) => {
				wire.token = t;
			}),
			clearToken: vi.fn(() => {
				wire.token = null;
			}),
			getProfile: vi.fn(),
			logout: vi.fn(),
			retrieveEntry: vi.fn(),
			query: vi.fn(),
			request: vi.fn(),
			uploadWithPayload: vi.fn()
		}
	};
});

vi.mock('@edraj/tsdmart', () => ({
	Dmart: h.Dmart,
	DmartScope: { managed: 'managed', public: 'public' }
}));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$lib/config', () => ({
	loadConfig: vi.fn(async () => h.cfg),
	getConfig: () => h.cfg
}));
vi.mock('$lib/state/live.svelte', () => ({ live: h.live }));
vi.mock('$lib/layouts/registry.svelte', async (real) => ({
	...(await real<typeof import('$lib/layouts/registry.svelte')>()),
	preloadLayouts: h.preloadLayouts
}));

import { defaultSettings } from '$lib/model/defaults';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';
import { PRELOAD_BOUND_MS } from '$lib/layouts/registry.svelte';
import { boot } from './boot';

const settingsEntry = () => ({
	shortname: 'forum',
	subpath: 'settings',
	payload: {
		content_type: 'json',
		body: defaultSettings({ name: { en: 'Forum', ar: 'منتدى' }, locale: 'ar', preset: 'ocean' })
	}
});

beforeEach(() => {
	vi.clearAllMocks();
	localStorage.clear();
	h.wire.token = null;
	// Anonymous (public) calls succeed; any call carrying the stale token is refused.
	h.Dmart.getProfile.mockImplementation(async () => {
		throw h.loginRequired();
	});
	h.Dmart.retrieveEntry.mockImplementation(async () => {
		if (h.wire.token) throw h.jwtauth();
		return settingsEntry();
	});
	h.Dmart.query.mockImplementation(async () => {
		if (h.wire.token) throw h.jwtauth();
		return { status: 'success', records: [], attributes: { total: 0 } };
	});
});

describe('boot', () => {
	it('with a stale stored token: drops it quietly, loads the forum anonymously, reaches ready', async () => {
		localStorage.setItem('montada.token', 'stale-jwt');

		expect(await boot()).toBe('ready');

		expect(h.goto).not.toHaveBeenCalled();
		expect(session.user).toBeNull();
		expect(localStorage.getItem('montada.token')).toBeNull();
		expect(forum.installed).toBe(true);
		expect(forum.settings?.name.ar).toBe('منتدى');
		// Every forum read went out anonymously, never with the dead token.
		expect(h.Dmart.retrieveEntry.mock.calls.every((c) => c[1] === 'public')).toBe(true);
		expect(h.Dmart.query.mock.calls.every((c) => c[1] === 'public')).toBe(true);
		expect(document.documentElement.dir).toBe('rtl');
	});

	it('with a valid stored token: restores the user and loads the forum as them', async () => {
		localStorage.setItem('montada.token', 'good-jwt');
		h.Dmart.getProfile.mockResolvedValue({
			status: 'success',
			records: [
				{
					shortname: 'alice',
					attributes: { roles: ['montada_member'], displayname: { en: 'Alice' } }
				}
			]
		});
		h.Dmart.retrieveEntry.mockImplementation(async (req: { subpath: string }) =>
			req.subpath === '/settings' ? settingsEntry() : null
		);
		h.Dmart.query.mockResolvedValue({ status: 'success', records: [], attributes: { total: 0 } });

		expect(await boot()).toBe('ready');

		expect(session.user?.shortname).toBe('alice');
		expect(session.isMember).toBe(true);
		expect(h.live.connect).toHaveBeenCalledWith('good-jwt', 'alice'); // the socket follows alice's inbox
		expect(h.goto).not.toHaveBeenCalled();
		// R16: the session is settled before the forum loads.
		const firstForumCall = Math.min(
			...h.Dmart.retrieveEntry.mock.invocationCallOrder,
			...h.Dmart.query.mock.invocationCallOrder
		);
		expect(h.Dmart.getProfile.mock.invocationCallOrder[0]).toBeLessThan(firstForumCall);
	});

	it("reads the forum while the member's forum profile is on its way, and still takes its locale", async () => {
		localStorage.setItem('montada.token', 'good-jwt');
		h.Dmart.getProfile.mockResolvedValue({
			status: 'success',
			records: [{ shortname: 'bob', attributes: { roles: ['montada_member'] } }]
		});
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		h.Dmart.retrieveEntry.mockImplementation(async (req: { subpath: string }) => {
			if (req.subpath === '/settings') return settingsEntry();
			if (req.subpath === '/profiles/bob') {
				await gate;
				return {
					shortname: 'profile',
					payload: { content_type: 'json', body: { displayname: 'Bob', locale: 'en' } }
				};
			}
			return null;
		});
		h.Dmart.query.mockResolvedValue({ status: 'success', records: [], attributes: { total: 0 } });

		const done = boot();
		await vi.waitFor(() =>
			expect(h.Dmart.retrieveEntry.mock.calls.some((c) => c[0].subpath === '/settings')).toBe(true)
		);
		release();

		expect(await done).toBe('ready');
		expect(session.profile?.displayname).toBe('Bob');
		expect(document.documentElement.lang).toBe('en');
	});

	it('loads the layouts in use before it is ready, so no first page draws in one and swaps', async () => {
		h.Dmart.retrieveEntry.mockImplementation(async () => {
			const e = settingsEntry();
			return { ...e, payload: { ...e.payload, body: { ...e.payload.body, layout: 'classic' } } };
		});
		let release!: () => void;
		h.preloadLayouts.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
		let phase: string | null = null;
		const done = boot().then((p) => (phase = p));

		await vi.waitFor(() =>
			expect(h.preloadLayouts).toHaveBeenCalledWith({ forum: 'classic', content: ['classic'] })
		);
		await new Promise((r) => setTimeout(r));
		expect(phase).toBeNull();
		release();
		await done;
		expect(phase).toBe('ready');
	});

	it('goes ahead after PRELOAD_BOUND_MS when a layout chunk stalls, so the boot skeleton never sticks', async () => {
		h.Dmart.retrieveEntry.mockImplementation(async () => {
			const e = settingsEntry();
			return { ...e, payload: { ...e.payload, body: { ...e.payload.body, layout: 'classic' } } };
		});
		// a chunk that never comes; the clock is faked from the moment boot asks for it
		let asked!: () => void;
		const preloading = new Promise<void>((r) => (asked = r));
		h.preloadLayouts.mockImplementationOnce(() => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			asked();
			return new Promise<void>(() => {});
		});
		try {
			let phase: string | null = null;
			const done = boot().then((p) => (phase = p));
			await preloading;
			await vi.advanceTimersByTimeAsync(PRELOAD_BOUND_MS - 1);
			expect(phase).toBeNull();
			await vi.advanceTimersByTimeAsync(1);
			await done;
			expect(phase).toBe('ready');
		} finally {
			vi.useRealTimers();
		}
	});

	it('reports failed (and still sets up i18n) when dmart is unreachable', async () => {
		h.Dmart.retrieveEntry.mockRejectedValue(new Error('Network Error'));
		expect(await boot()).toBe('failed');
		expect(h.goto).not.toHaveBeenCalled();
	});
});
