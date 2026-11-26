import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
	getEntry: vi.fn(),
	query: vi.fn(),
	create: vi.fn(),
	patch: vi.fn(),
	upload: vi.fn(),
	payloadUrl: vi.fn(
		(rt: string, subpath: string, shortname: string, ext: string) =>
			`http://d:8383/public/payload/${rt}/montada/${subpath.replace(/^\/+/, '')}/${shortname}.${ext}`
	)
}));
vi.mock('$lib/dmart/client', () => h);

import {
	avatarUrl,
	ensureOwnProfile,
	forgetProfile,
	getProfile,
	primeProfiles,
	PROFILE_MEMO_MAX,
	PROFILE_TTL_MS,
	profileSince,
	setOwnAvatar
} from './profiles';

/**
 * The REAL shape of `GET /public|managed/entry/content/montada/profiles/alice/profile
 * ?retrieve_json_payload=true&retrieve_attachments=true` (captured from csdmart 1.7.12):
 * a bare meta object — no `subpath`, no `attributes` wrapper, payload at the top level.
 * `attachments` is present only when there are some; each item keeps its `attributes` wrapper.
 */
const bareProfileEntry = (extra: Record<string, unknown> = {}) => ({
	shortname: 'profile',
	uuid: 'de0816e7-5a89-494e-826d-6c3a1f04b4e0',
	is_active: true,
	created_at: '2026-11-17T08:57:47.306212',
	updated_at: '2026-11-17T08:57:47.306212',
	owner_shortname: 'alice',
	payload: {
		content_type: 'json',
		schema_shortname: 'profile',
		checksum: 'd922e7e036f46900c8bcfe274767b0bfcca3f84db566c88d3701264c7f0c8ca2',
		body: { bio: 'Hi', locale: 'ar', displayname: 'Alice' }
	},
	relationships: [],
	...extra
});

const avatarAttachment = {
	media: [
		{
			resource_type: 'media',
			shortname: 'avatar',
			subpath: 'profiles/alice',
			uuid: 'a1',
			attributes: {
				is_active: true,
				created_at: '2026-11-17T09:00:00.000001',
				updated_at: '2026-11-17T09:00:00.000001',
				owner_shortname: 'alice',
				payload: { content_type: 'image', body: 'avatar.png', checksum: 'c0ffee1234567890abcdef' }
			},
			retrieve_lock_status: false
		}
	]
};

beforeEach(() => {
	vi.clearAllMocks();
	forgetProfile();
});

describe('getProfile with the bare entry dmart really returns', () => {
	it('maps displayname, bio and locale (no subpath on the entry)', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry());
		const p = await getProfile('alice');
		expect(h.getEntry).toHaveBeenCalledWith('content', '/profiles/alice', 'profile', {
			attachments: true
		});
		expect(p).toEqual({
			shortname: 'alice',
			displayname: 'Alice',
			bio: 'Hi',
			locale: 'ar',
			avatar: null,
			show_online: true,
			signature: ''
		});
	});

	it('takes the avatar from the media attachment and builds its URL', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry({ attachments: avatarAttachment }));
		const p = await getProfile('alice');
		expect(p?.avatar).toBe('avatar.png?v=c0ffee1234567890');
		expect(avatarUrl(p!)).toBe(
			'http://d:8383/public/payload/media/montada/profiles/alice/profile/avatar.png?v=c0ffee1234567890'
		);
	});

	it('works for an Arabic username', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry({ owner_shortname: 'سعيد_1' }));
		const p = await getProfile('سعيد_1');
		expect(p?.shortname).toBe('سعيد_1');
		expect(p?.displayname).toBe('Alice');
	});

	it('is null when the user has no profile', async () => {
		h.getEntry.mockResolvedValue(null);
		expect(await getProfile('ghost')).toBeNull();
	});

	it('ensureOwnProfile returns the existing profile without creating one', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry());
		const p = await ensureOwnProfile('alice', 'Alice A.');
		expect(p.displayname).toBe('Alice');
		expect(h.create).not.toHaveBeenCalled();
	});
});

// A top-level `tags` or `acl` on a member create is refused by dmart (member_profile restricts
// both: no member moves into profiles/<me>/…, no member ACLs). Exact keys pin it.
describe('own profile writes send exactly is_active + payload (no top-level tags or acl)', () => {
	it('ensureOwnProfile creates with exactly is_active and payload', async () => {
		h.getEntry.mockResolvedValue(null);
		h.create.mockResolvedValue({ shortname: 'profile' });
		await ensureOwnProfile('alice', 'Alice');
		expect(h.create).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, attrs] = h.create.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['content', '/profiles/alice', 'profile']);
		expect(Object.keys(attrs).sort()).toEqual(['is_active', 'payload']);
		expect(Object.keys(attrs.payload).sort()).toEqual(['body', 'content_type', 'schema_shortname']);
	});

	it('setOwnAvatar uploads with exactly is_active', async () => {
		h.upload.mockResolvedValue({ shortname: 'avatar' });
		await setOwnAvatar('alice', new File(['x'], 'a.png', { type: 'image/png' }));
		const attrs = h.upload.mock.calls[0][4];
		expect(Object.keys(attrs)).toEqual(['is_active']);
	});
});

/**
 * A `/profiles` query record (search, retrieve_json_payload, retrieve_attachments): unlike the
 * entry route it keeps the `subpath` and the `attributes` wrapper; attachments sit beside them.
 */
const profileRecord = (user: string, extra: Record<string, unknown> = {}) => ({
	resource_type: 'content',
	shortname: 'profile',
	subpath: `profiles/${user}`,
	uuid: `uuid-${user}`,
	attributes: {
		is_active: true,
		created_at: '2026-11-01T08:00:00.000000',
		updated_at: '2026-11-01T08:00:00.000000',
		owner_shortname: user,
		payload: {
			content_type: 'json',
			schema_shortname: 'profile',
			body: { displayname: user[0].toUpperCase() + user.slice(1), bio: '', locale: null }
		}
	},
	...extra
});

const found = (...records: unknown[]) => ({ records, total: records.length });

describe('primeProfiles: one query for the users a page is about to show', () => {
	it('reads several users with one query, and their getProfile sends no GET (even while it runs)', async () => {
		h.query.mockResolvedValue(
			found(profileRecord('alice', { attachments: avatarAttachment }), profileRecord('bob'))
		);
		const prime = primeProfiles(['alice', 'bob', 'alice', '', 'a b', '../x']);
		const early = getProfile('alice'); // shares the batch in flight
		await prime;
		const [a, b] = await Promise.all([early, getProfile('bob')]);
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query).toHaveBeenCalledWith({
			type: 'search',
			subpath: '/profiles',
			filter_types: ['content'],
			filter_schema_names: ['profile'],
			search: '@subpath:/profiles/alice|/profiles/bob',
			retrieve_json_payload: true,
			retrieve_attachments: true,
			limit: 2
		});
		expect(h.getEntry).not.toHaveBeenCalled();
		expect(a).toEqual({
			shortname: 'alice',
			displayname: 'Alice',
			bio: '',
			locale: null,
			avatar: 'avatar.png?v=c0ffee1234567890',
			show_online: true,
			signature: ''
		});
		expect(avatarUrl(a!)).toBe(
			'http://d:8383/public/payload/media/montada/profiles/alice/profile/avatar.png?v=c0ffee1234567890'
		);
		expect(b?.displayname).toBe('Bob');
		expect(b?.avatar).toBeNull();
	});

	it('does not ask again for memoized users; a user missing from the result has no profile', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry());
		await getProfile('alice');
		h.query.mockResolvedValue(found(profileRecord('bob')));
		await primeProfiles(['alice', 'bob', 'carol']);
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			search: '@subpath:/profiles/bob|/profiles/carol',
			limit: 2
		});
		expect(await getProfile('carol')).toBeNull();
		expect((await getProfile('bob'))?.displayname).toBe('Bob');
		expect(h.getEntry).toHaveBeenCalledTimes(1);
		await primeProfiles(['alice', 'bob', 'carol']);
		expect(h.query).toHaveBeenCalledTimes(1);
	});

	it('takes only the profile entry of a listed user from the result', async () => {
		h.query.mockResolvedValue(
			found(
				profileRecord('alice', { shortname: 'draft' }),
				profileRecord('mallory'),
				profileRecord('bob')
			)
		);
		await primeProfiles(['alice', 'bob']);
		expect(await getProfile('alice')).toBeNull();
		expect((await getProfile('bob'))?.displayname).toBe('Bob');
		expect(h.getEntry).not.toHaveBeenCalled();
	});

	it('asks at most 100 users per query', async () => {
		h.query.mockResolvedValue(found());
		const users = Array.from({ length: 150 }, (_, i) => `u${i}`);
		await primeProfiles(users);
		expect(h.query).toHaveBeenCalledTimes(2);
		expect(h.query.mock.calls.map((c) => c[0].limit)).toEqual([100, 50]);
		expect(h.query.mock.calls[1][0].search).toBe(
			'@subpath:' +
				users
					.slice(100)
					.map((u) => `/profiles/${u}`)
					.join('|')
		);
	});

	it('a failed batch never rejects, and getProfile then reads the user on its own', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let fail: (e: Error) => void = () => {};
		h.query.mockReturnValue(new Promise((_, reject) => (fail = reject)));
		h.getEntry.mockResolvedValue(bareProfileEntry());
		const prime = primeProfiles(['alice', 'bob']);
		const early = getProfile('alice'); // was waiting on the batch
		fail(new Error('down'));
		await expect(prime).resolves.toBeUndefined();
		expect((await early)?.displayname).toBe('Alice');
		expect((await getProfile('bob'))?.displayname).toBe('Alice');
		expect(h.getEntry).toHaveBeenCalledTimes(2);
		expect(h.getEntry).toHaveBeenCalledWith('content', '/profiles/bob', 'profile', {
			attachments: true
		});
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('the profile memo', () => {
	afterEach(() => vi.useRealTimers());

	it('expires after 5 minutes', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-25T10:00:00Z'));
		h.getEntry.mockResolvedValue(bareProfileEntry());
		await getProfile('alice');
		vi.setSystemTime(new Date('2026-11-25T10:04:59Z'));
		await getProfile('alice');
		expect(h.getEntry).toHaveBeenCalledTimes(1);
		vi.setSystemTime(new Date('2026-11-25T10:05:00Z'));
		await getProfile('alice');
		expect(h.getEntry).toHaveBeenCalledTimes(2);
		expect(PROFILE_TTL_MS).toBe(5 * 60_000);
	});

	it('primeProfiles asks again for a user whose memo expired', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-25T10:00:00Z'));
		h.query.mockResolvedValue(found(profileRecord('alice')));
		await primeProfiles(['alice']);
		await primeProfiles(['alice']);
		expect(h.query).toHaveBeenCalledTimes(1);
		vi.setSystemTime(new Date('2026-11-25T10:05:00Z'));
		await primeProfiles(['alice']);
		expect(h.query).toHaveBeenCalledTimes(2);
	});

	it('keeps at most 2000 users, dropping the oldest', async () => {
		h.getEntry.mockResolvedValue(null);
		for (let i = 0; i <= PROFILE_MEMO_MAX; i++) await getProfile(`u${i}`);
		expect(h.getEntry).toHaveBeenCalledTimes(PROFILE_MEMO_MAX + 1);
		await getProfile(`u${PROFILE_MEMO_MAX}`);
		await getProfile('u1');
		expect(h.getEntry).toHaveBeenCalledTimes(PROFILE_MEMO_MAX + 1);
		await getProfile('u0');
		expect(h.getEntry).toHaveBeenCalledTimes(PROFILE_MEMO_MAX + 2);
		expect(PROFILE_MEMO_MAX).toBe(2000);
	});

	it('forgetProfile drops one user or all', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry());
		await Promise.all([getProfile('alice'), getProfile('bob')]);
		forgetProfile('alice');
		await Promise.all([getProfile('alice'), getProfile('bob')]);
		expect(h.getEntry).toHaveBeenCalledTimes(3);
		forgetProfile();
		await getProfile('bob');
		expect(h.getEntry).toHaveBeenCalledTimes(4);
	});
});

describe('profileSince: the join date, read with the profile', () => {
	it('comes from the same GET as the profile', async () => {
		h.getEntry.mockResolvedValue(bareProfileEntry());
		const [p, since] = await Promise.all([getProfile('alice'), profileSince('alice')]);
		expect(p?.displayname).toBe('Alice');
		expect(since).toEqual(new Date(2026, 10, 17, 8, 57, 47, 306));
		expect(h.getEntry).toHaveBeenCalledTimes(1);
	});

	it('comes from the primed query record (attributes.created_at), with no GET', async () => {
		h.query.mockResolvedValue(found(profileRecord('alice')));
		await primeProfiles(['alice', 'carol']);
		expect(await profileSince('alice')).toEqual(new Date(2026, 10, 1, 8, 0, 0, 0));
		expect(await profileSince('carol')).toBeNull();
		expect(h.getEntry).not.toHaveBeenCalled();
	});

	it('after ensureOwnProfile creates the profile: the date dmart answered, else one read of it', async () => {
		h.getEntry.mockResolvedValue(null);
		h.create.mockResolvedValue({
			shortname: 'profile',
			attributes: { created_at: '2026-11-20T10:00:00.000000' }
		});
		await ensureOwnProfile('alice', 'Alice');
		expect(h.getEntry).toHaveBeenCalledTimes(1);
		expect(await profileSince('alice')).toEqual(new Date(2026, 10, 20, 10, 0, 0, 0));
		expect(h.getEntry).toHaveBeenCalledTimes(1);

		h.create.mockResolvedValue({ shortname: 'profile' });
		await ensureOwnProfile('bob', 'Bob');
		h.getEntry.mockResolvedValue({ created_at: '2026-11-21T10:00:00.000000' });
		expect(await profileSince('bob')).toEqual(new Date(2026, 10, 21, 10, 0, 0, 0));
		expect(await profileSince('bob')).toEqual(new Date(2026, 10, 21, 10, 0, 0, 0));
		expect(h.getEntry).toHaveBeenCalledTimes(3);
		expect(h.getEntry).toHaveBeenLastCalledWith('content', '/profiles/bob', 'profile');
		expect((await getProfile('bob'))?.displayname).toBe('Bob');
		expect(h.getEntry).toHaveBeenCalledTimes(3);
	});
});
