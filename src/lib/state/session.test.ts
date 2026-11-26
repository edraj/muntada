import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import type { Category, CustomRole, ForumSettings, TierKey } from '$lib/model/types';

const h = vi.hoisted(() => ({
	goto: vi.fn(),
	client: {
		setToken: vi.fn(),
		hasToken: vi.fn(() => false),
		getProfile: vi.fn(),
		logout: vi.fn(async () => {})
	},
	profiles: {
		getProfile: vi.fn(async () => null),
		ensureOwnProfile: vi.fn(async (user: string, displayname: string) => ({
			shortname: user,
			displayname,
			bio: '',
			locale: null,
			avatar: null
		}))
	},
	live: { connect: vi.fn(), disconnect: vi.fn() },
	forum: { settings: null as ForumSettings | null, categories: [] as Category[] }
}));

vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$lib/dmart/client', () => h.client);
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://d:8383', space: 'montada' })
}));
vi.mock('$lib/forum/profiles', () => h.profiles);
vi.mock('./live.svelte', () => ({ live: h.live }));
vi.mock('./forum.svelte', () => ({ forum: h.forum }));

import { draftKey, saveDraft } from './drafts';
import { PROFILE_MAX_AGE_MS, session } from './session.svelte';

const account = (roles: string[]) => ({
	shortname: 'alice',
	roles,
	email: 'a@x.co',
	displayname: 'Alice'
});

const cat = (key: string, tier: TierKey): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 0,
	parent: null,
	post_types: [],
	tier
});
const RA = 'ra0000000';
const role = (applied: Record<string, 'read'>): CustomRole => ({
	key: RA,
	name: { en: 'Founders' },
	description: {},
	powers: applied,
	applied
});
const MEMBER_SCOPES = [
	'/c/pub',
	'/c/pubreply',
	'/c/pubstaff',
	'/c/mem',
	'/c/memreply',
	'/c/memstaff'
];
/** The forum the session reads: a private category `f` and a role reading it. */
function forumWith(o: { requireLogin?: boolean; cats?: Category[]; roles?: CustomRole[] } = {}) {
	const s = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'ocean' });
	s.access.require_login_to_read = o.requireLogin ?? false;
	s.custom_roles = o.roles ?? [role({ f: 'read' })];
	h.forum.settings = s;
	h.forum.categories = o.cats ?? [cat('general', 'pub'), cat('f', 'priv')];
}
async function restoreAs(roles: string[]) {
	localStorage.setItem('montada.token', 'tok');
	h.client.getProfile.mockResolvedValue(account(roles));
	await session.restore();
}

beforeEach(async () => {
	vi.clearAllMocks();
	localStorage.clear();
	forumWith();
	await session.signOut();
	vi.clearAllMocks();
});

describe('expire', () => {
	it('called twice, navigates to login once with a return URL', () => {
		window.history.replaceState(null, '', '/t/general/ab12?x=1');
		session.expire();
		session.expire();
		expect(h.goto).toHaveBeenCalledTimes(1);
		expect(h.goto).toHaveBeenCalledWith('/login?next=' + encodeURIComponent('/t/general/ab12?x=1'));
		expect(session.user).toBeNull();
		expect(h.live.disconnect).toHaveBeenCalled();
	});

	it('fires again after a fresh sign-in', async () => {
		h.client.getProfile.mockResolvedValue(account(['montada_member']));
		session.expire();
		await session.signIn('tok2');
		session.expire();
		expect(h.goto).toHaveBeenCalledTimes(2);
	});
});

describe('restore', () => {
	it('with roles [montada_member] gives role member', async () => {
		localStorage.setItem('montada.token', 'tok');
		h.client.getProfile.mockResolvedValue(account(['montada_member']));
		await session.restore();
		expect(h.client.setToken).toHaveBeenCalledWith('tok');
		expect(session.user?.shortname).toBe('alice');
		expect(session.role).toBe('member');
		expect(session.isMember).toBe(true);
		expect(session.isModerator).toBe(false);
		expect(session.isAdmin).toBe(false);
		expect(h.profiles.getProfile).toHaveBeenCalledWith('alice');
		expect(h.live.connect).toHaveBeenCalledWith('tok', 'alice'); // the socket follows alice's inbox
	});

	it('maps moderator and admin roles', async () => {
		localStorage.setItem('montada.token', 'tok');
		h.client.getProfile.mockResolvedValue(account(['montada_moderator', 'montada_member']));
		await session.restore();
		expect(session.role).toBe('moderator');
		expect(session.isModerator).toBe(true);
		expect(session.isAdmin).toBe(false);
		h.client.getProfile.mockResolvedValue(account(['montada_admin']));
		await session.restore();
		expect(session.isAdmin).toBe(true);
	});

	it('without a stored token stays anonymous and makes no call', async () => {
		await session.restore();
		expect(h.client.getProfile).not.toHaveBeenCalled();
		expect(session.user).toBeNull();
		expect(session.role).toBe('anonymous');
	});

	it('drops a stored token that dmart rejects, quietly', async () => {
		localStorage.setItem('montada.token', 'stale');
		h.client.getProfile.mockResolvedValue(null);
		await session.restore();
		expect(session.user).toBeNull();
		expect(localStorage.getItem('montada.token')).toBeNull();
		expect(h.goto).not.toHaveBeenCalled();
	});
});

describe('signIn / signOut', () => {
	it('signIn persists the token, ensures the profile and opens the socket', async () => {
		h.client.getProfile.mockResolvedValue(account(['montada_member']));
		await session.signIn('tok');
		expect(localStorage.getItem('montada.token')).toBe('tok');
		expect(h.client.setToken).toHaveBeenCalledWith('tok');
		expect(h.profiles.ensureOwnProfile).toHaveBeenCalledWith('alice', 'Alice');
		expect(session.profile?.displayname).toBe('Alice');
		expect(h.live.connect).toHaveBeenCalledWith('tok', 'alice'); // the socket follows alice's inbox
	});

	it('signIn falls back to the shortname as display name', async () => {
		h.client.getProfile.mockResolvedValue({ ...account(['montada_member']), displayname: null });
		await session.signIn('tok');
		expect(h.profiles.ensureOwnProfile).toHaveBeenCalledWith('alice', 'alice');
	});

	it('signIn rejects a token dmart does not accept', async () => {
		h.client.getProfile.mockResolvedValue(null);
		await expect(session.signIn('bad')).rejects.toThrow();
		expect(localStorage.getItem('montada.token')).toBeNull();
	});

	it('signOut logs out on the server, clears and disconnects', async () => {
		h.client.getProfile.mockResolvedValue(account(['montada_member']));
		await session.signIn('tok');
		await session.signOut();
		expect(h.client.logout).toHaveBeenCalledTimes(1);
		expect(session.user).toBeNull();
		expect(session.profile).toBeNull();
		expect(session.role).toBe('anonymous');
		expect(localStorage.getItem('montada.token')).toBeNull();
		expect(h.live.disconnect).toHaveBeenCalled();
	});

	it('signOut drops the member’s drafts from this browser, not another member’s', async () => {
		h.client.getProfile.mockResolvedValue(account(['montada_member']));
		await session.signIn('tok');
		saveDraft('alice', 'reply:t1', { body: 'mine' });
		saveDraft('alice', 'edit:p1', { body: 'mine too' });
		saveDraft('bob', 'reply:t1', { body: 'bob’s' });
		await session.signOut();
		expect(localStorage.getItem(draftKey('alice', 'reply:t1'))).toBeNull();
		expect(localStorage.getItem(draftKey('alice', 'edit:p1'))).toBeNull();
		expect(localStorage.getItem(draftKey('bob', 'reply:t1'))).not.toBeNull();
	});

	it('an expired session keeps the member’s drafts for the next sign-in', async () => {
		h.client.getProfile.mockResolvedValue(account(['montada_member']));
		await session.signIn('tok');
		saveDraft('alice', 'reply:t1', { body: 'mine' });
		session.expire();
		expect(session.user).toBeNull();
		expect(localStorage.getItem(draftKey('alice', 'reply:t1'))).not.toBeNull();
	});
});

describe('access', () => {
	it('follows the account roles, the role definitions and the categories', async () => {
		await restoreAs(['montada_member']);
		expect(session.access.scopes).toEqual(MEMBER_SCOPES);
		expect(session.access.canRead({ key: 'f', tier: 'priv' })).toBe(false);
		await restoreAs(['montada_member', `montada_cr_${RA}`]);
		expect(session.access.scopes).toEqual([...MEMBER_SCOPES, '/c/priv/f']);
		expect(session.access.held).toEqual([RA]);
		expect(session.access.canRead({ key: 'f', tier: 'priv' })).toBe(true);
	});

	it('a visitor gets the public tiers, or nothing when the forum requires a sign-in', async () => {
		expect(session.access.scopes).toEqual(['/c/pub', '/c/pubreply', '/c/pubstaff']);
		forumWith({ requireLogin: true });
		await restoreAs(['montada_member']); // the forum mock is not reactive: change the user
		await session.signOut();
		expect(session.access.scopes).toEqual([]);
	});

	it('warns once per distinct overflow', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const keys = Array.from({ length: 18 }, (_, i) => `k${String(i).padStart(2, '0')}`);
		const read = Object.fromEntries(keys.map((k) => [k, 'read' as const]));
		forumWith({ cats: keys.map((k) => cat(k, 'priv')), roles: [role(read)] });
		const overflowWarnings = () =>
			warn.mock.calls.filter((c) => String(c[0]).includes('forum-wide lists and counts leave out'));
		await restoreAs(['montada_member', `montada_cr_${RA}`]);
		expect(session.access.overflow).toEqual(['k16', 'k17']);
		void session.access.scopes;
		await restoreAs(['montada_member', `montada_cr_${RA}`]); // same overflow again
		void session.access.scopes;
		expect(overflowWarnings()).toHaveLength(1);
		forumWith({
			cats: [...keys, 'k18'].map((k) => cat(k, 'priv')),
			roles: [role({ ...read, k18: 'read' })]
		});
		await restoreAs(['montada_member', `montada_cr_${RA}`]);
		expect(session.access.overflow).toEqual(['k16', 'k17', 'k18']);
		expect(overflowWarnings()).toHaveLength(2);
		warn.mockRestore();
	});
});

describe('revalidate', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});
	const focus = async () => {
		window.dispatchEvent(new Event('focus'));
		await vi.advanceTimersByTimeAsync(0);
	};

	it('revalidate re-reads the profile on refocus after 5 minutes, not before; new roles change access.scopes', async () => {
		expect(PROFILE_MAX_AGE_MS).toBe(5 * 60_000);
		await restoreAs(['montada_member']);
		expect(session.access.scopes).toEqual(MEMBER_SCOPES);
		h.client.getProfile.mockClear();
		h.client.getProfile.mockResolvedValue(account(['montada_member', `montada_cr_${RA}`]));

		await vi.advanceTimersByTimeAsync(PROFILE_MAX_AGE_MS - 1000);
		await focus();
		expect(h.client.getProfile).not.toHaveBeenCalled();
		expect(session.access.scopes).toEqual(MEMBER_SCOPES);

		await vi.advanceTimersByTimeAsync(2000);
		window.dispatchEvent(new Event('focus'));
		await focus(); // one read, not two
		expect(h.client.getProfile).toHaveBeenCalledTimes(1);
		expect(session.user?.roles).toEqual(['montada_member', `montada_cr_${RA}`]);
		expect(session.access.scopes).toEqual([...MEMBER_SCOPES, '/c/priv/f']);

		await focus(); // fresh again
		expect(h.client.getProfile).toHaveBeenCalledTimes(1);
	});

	it('keeps the same user when nothing changed', async () => {
		await restoreAs(['montada_member']);
		const before = session.user;
		await vi.advanceTimersByTimeAsync(PROFILE_MAX_AGE_MS + 1);
		await focus();
		expect(h.client.getProfile).toHaveBeenCalledTimes(2);
		expect(session.user).toBe(before);
	});

	it('never reads for a visitor', async () => {
		await vi.advanceTimersByTimeAsync(PROFILE_MAX_AGE_MS + 1);
		await focus();
		expect(h.client.getProfile).not.toHaveBeenCalled();
	});

	it('a failed re-read is logged, not thrown, and keeps the session', async () => {
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		await restoreAs(['montada_member']);
		h.client.getProfile.mockRejectedValueOnce(new Error('offline'));
		await vi.advanceTimersByTimeAsync(PROFILE_MAX_AGE_MS + 1);
		await focus();
		expect(session.user?.shortname).toBe('alice');
		expect(err).toHaveBeenCalled();
		err.mockRestore();
	});

	it('a token dmart no longer accepts ends the session', async () => {
		await restoreAs(['montada_member']);
		h.client.getProfile.mockResolvedValueOnce(null);
		h.client.hasToken.mockReturnValue(false);
		await vi.advanceTimersByTimeAsync(PROFILE_MAX_AGE_MS + 1);
		await focus();
		expect(session.user).toBeNull();
		expect(h.goto).toHaveBeenCalledTimes(1);
	});
});
