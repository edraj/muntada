// The members directory (/members) against the live dmart: one page of profiles at a time, newest
// joined first, oldest first or by name (Arabic names too), narrowed by a typed name that matches
// the display name or the username, in any case, with the total. A banned account's profile and
// an account's with no forum role (the global admin) are unlisted: out of every page and the total.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it, vi } from 'vitest';

// the back office (setBanned) reads the forum's space from the app config, and logs as the session
vi.mock('$lib/state/session.svelte', () => ({
	session: { user: null, access: { canModerate: () => true } }
}));
vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
import { getEntry } from '$lib/dmart/client';
import { setBanned } from '$lib/forum/admin/users';
import { membersPage } from '$lib/forum/members';
import { updateOwnProfile } from '$lib/forum/profiles';
import { setUnlisted } from '$lib/forum/unlisted';
import { rolesForForumRole } from '$lib/model/permissions';
import { installSteps, updateInput } from '$lib/setup/installer';
import { SPACE, content, freshForum, mk, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const people: [string, string][] = [
	['itmema', 'Zainab Ali'],
	['itmemb', 'adam smith'],
	['itmemc', 'سارة أحمد']
];
const made: U[] = [];

beforeAll(async () => {
	await freshForum();
	for (const [prefix, displayname] of people) {
		const u = await registerUser(prefix);
		await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
		const res = await mk(
			u.token,
			'content',
			`profiles/${u.shortname}`,
			'profile',
			content('profile', { displayname, bio: '', locale: null })
		);
		expect(res.status).toBe('success');
		made.push(u);
		await new Promise((r) => setTimeout(r, 20)); // join dates in order
	}
	useClient(made[0].token);
}, 120_000);

describe('members directory', () => {
	it('lists the newest joined first, or the oldest, with the total', async () => {
		const newest = await membersPage({ sort: 'newest' });
		expect(newest.total).toBe(3);
		expect(newest.rows.map((r) => r.user)).toEqual(made.map((u) => u.shortname).reverse());
		expect(newest.rows.every((r) => r.joined instanceof Date)).toBe(true);
		const oldest = await membersPage({ sort: 'oldest', limit: 2 });
		expect(oldest.total).toBe(3);
		expect(oldest.rows.map((r) => r.user)).toEqual(made.slice(0, 2).map((u) => u.shortname));
		const rest = await membersPage({ sort: 'oldest', limit: 2, offset: 2 });
		expect(rest.rows.map((r) => r.user)).toEqual([made[2].shortname]);
	});

	it('sorts by display name, whatever its case, Latin before Arabic', async () => {
		const p = await membersPage({ sort: 'name' });
		expect(p.rows.map((r) => r.profile.displayname)).toEqual([
			'adam smith',
			'Zainab Ali',
			'سارة أحمد'
		]);
	});

	it('finds a member by part of the name, in any case, or by the username', async () => {
		const byName = await membersPage({ sort: 'name', text: 'ALI' });
		expect(byName.rows.map((r) => r.user)).toEqual([made[0].shortname]);
		expect(byName.total).toBe(1);
		const twoWords = await membersPage({ sort: 'name', text: 'smith ad' });
		expect(twoWords.rows.map((r) => r.user)).toEqual([made[1].shortname]);
		const arabic = await membersPage({ sort: 'name', text: 'أحمد' });
		expect(arabic.rows.map((r) => r.user)).toEqual([made[2].shortname]);
		const handle = await membersPage({ sort: 'name', text: made[1].shortname });
		expect(handle.rows.map((r) => r.user)).toEqual([made[1].shortname]);
		const none = await membersPage({ sort: 'name', text: 'nobody*(here)' });
		expect(none).toEqual({ rows: [], total: 0 });
	});

	it('does not match the profiles folder itself: "pro" or one letter finds names, not everyone', async () => {
		expect((await membersPage({ sort: 'name', text: 'pro' })).total).toBe(0);
		expect((await membersPage({ sort: 'name', text: 'files' })).total).toBe(0);
		// "z" is in Zainab's name only (the usernames are itmem…)
		const z = await membersPage({ sort: 'name', text: 'z' });
		expect(z.rows.map((r) => r.user)).toEqual([made[0].shortname]);
	});
});

/** The directory's users, newest first, as `token` reads it. */
async function listed(token: string, text?: string): Promise<{ users: string[]; total: number }> {
	useClient(token);
	const p = await membersPage({ sort: 'newest', text });
	return { users: p.rows.map((r) => r.user), total: p.total };
}

/** `user`'s stored profile (tags, body, attachments), as the global admin reads it. */
async function storedProfile(user: string): Promise<any> {
	useClient(await adminToken());
	return getEntry('content', `/profiles/${user}`, 'profile', { attachments: true });
}

/** A 1x1 PNG. */
const PNG = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
	),
	(ch) => ch.charCodeAt(0)
);

describe('unlisted members', () => {
	let fa: U;
	let reader: U;

	beforeAll(async () => {
		// neither has a profile, so the directory still holds the three members above
		fa = await registerUser('itmemfa');
		await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
		reader = await registerUser('itmemrd');
		await grantRoles(reader.shortname, rolesForForumRole(SPACE, 'member'));
		// adam's avatar, to see it survive the tag writes
		const { setOwnAvatar } = await import('$lib/forum/profiles');
		useClient(made[1].token);
		await setOwnAvatar(made[1].shortname, new File([PNG], 'a.png', { type: 'image/png' }));
	}, 60_000);

	it("a forum admin's ban takes the member out of every page and the total; the unban brings it back", async () => {
		const adam = made[1].shortname;
		useClient(fa.token);
		await setBanned(adam, true, []);
		const banned = await listed(reader.token);
		expect(banned.total).toBe(2);
		expect(banned.users).toEqual([made[2].shortname, made[0].shortname]);
		expect((await listed(reader.token, 'adam')).total).toBe(0);
		// the profile is still there, and still public: only its tags changed
		const stored = await storedProfile(adam);
		expect(stored.tags).toContain('unlisted');
		expect(stored.payload.body.displayname).toBe('adam smith');
		expect(JSON.stringify(stored.attachments ?? {})).toContain('avatar');
		const asVisitor = await api().entry(`content/${SPACE}/profiles/${adam}/profile`);
		expect(asVisitor.payload?.body?.displayname).toBe('adam smith');

		useClient(fa.token);
		await setBanned(adam, false, []);
		const back = await listed(reader.token);
		expect(back.total).toBe(3);
		expect(back.users).toContain(adam);
		const after = await storedProfile(adam);
		expect(after.tags ?? []).not.toContain('unlisted');
		expect(after.payload.body.displayname).toBe('adam smith');
		expect(JSON.stringify(after.attachments ?? {})).toContain('avatar');
	});

	it('a member can neither unlist nor relist itself, and its own edits keep the tag', async () => {
		const sara = made[2];
		const ownTags = (tags: string[]) =>
			api(sara.token).request({
				request_type: 'update',
				space_name: SPACE,
				records: [
					{
						resource_type: 'content',
						subpath: `profiles/${sara.shortname}`,
						shortname: 'profile',
						attributes: { tags }
					}
				]
			});
		expect((await ownTags(['unlisted'])).status).toBe('failed');
		expect((await listed(reader.token)).users).toContain(sara.shortname);

		useClient(fa.token);
		expect(await setUnlisted(sara.shortname, true)).toBe('changed');
		expect((await ownTags([])).status).toBe('failed');
		useClient(sara.token);
		await updateOwnProfile(sara.shortname, { bio: 'still here' });
		const now = await listed(reader.token);
		expect(now.users).not.toContain(sara.shortname);
		expect(now.total).toBe(2);
		expect((await storedProfile(sara.shortname)).payload.body.bio).toBe('still here');

		useClient(fa.token);
		expect(await setUnlisted(sara.shortname, false)).toBe('changed');
		expect((await listed(reader.token)).total).toBe(3);
	});

	it('Update forum unlists the server account and bans made outside the forum, and lists a member again', async () => {
		const admin = await adminToken();
		// the global admin's profile, as a first install makes it
		const made1 = await mk(
			admin,
			'content',
			'profiles/dmart',
			'profile',
			content('profile', { displayname: 'dmart', bio: '', locale: null })
		);
		expect(made1.status).toBe('success');
		// a ban in dmart's own admin, and a member unlisted by mistake
		const zainab = made[0].shortname;
		const off = await api(admin).request({
			request_type: 'update',
			space_name: 'management',
			records: [
				{
					resource_type: 'user',
					subpath: 'users',
					shortname: zainab,
					attributes: { is_active: false }
				}
			]
		});
		expect(off.status).toBe('success');
		useClient(admin);
		await setUnlisted(made[2].shortname, true);
		const before = await listed(reader.token);
		expect(before.users).toContain('dmart');
		expect(before.users).toContain(zainab);
		expect(before.users).not.toContain(made[2].shortname);

		useClient(admin);
		const directory = installSteps(await updateInput(SPACE)).find((s) => s.id === 'directory')!;
		expect(await directory.run()).toBe('updated');
		const after = await listed(reader.token);
		expect(after.users.sort()).toEqual([made[1].shortname, made[2].shortname].sort());
		expect(after.total).toBe(2);
		// nothing left to do on a second run
		useClient(admin);
		expect(await directory.run()).toBe('exists');
	});
});
