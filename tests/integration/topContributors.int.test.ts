// "Top contributors this month" on the dev dmart (src/lib/forum/topContributors.ts): posts per
// member in the reader's scopes only, deleted posts left out.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchCategories } from '$lib/forum/settings';
import { fetchTopContributors } from '$lib/forum/topContributors';
import { accessFor } from '$lib/model/access';
import { rolesForForumRole } from '$lib/model/permissions';
import { SPACE, content, freshForum, mk, reply, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U;
let bob: U;

const scopesFor = async (role: 'member' | 'anonymous' | 'admin') =>
	accessFor({
		space: SPACE,
		role,
		accountRoles: [],
		customRoles: [],
		categories: await fetchCategories(),
		requireLogin: false
	}).scopes;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	alice = await registerUser('ittopa');
	bob = await registerUser('ittopb');
	for (const u of [alice, bob]) await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));

	const t = await thread(alice.token, 'pub', 'general', 'Alice thread');
	const path = `c/pub/general/${t}`;
	await reply(alice.token, path);
	await reply(alice.token, path);
	await reply(bob.token, path);
	// a deleted reply of bob's does not count
	const gone = await mk(
		bob.token,
		'content',
		path,
		'auto',
		content('reply', { body: 'gone', quote_of: null, deleted: true })
	);
	expect(gone.status).toBe('success');

	// staff-only posts by the dmart admin: only staff scopes can count them
	const staff = await thread(admin, 'staff', 'team', 'Staff thread');
	for (let i = 0; i < 3; i++) await reply(admin, `c/staff/team/${staff}`);
}, 60_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('fetchTopContributors', () => {
	it('counts the admin staff posts in the admin scopes (control for the exclusions below)', async () => {
		useClient(admin);
		const got = await fetchTopContributors(await scopesFor('admin'));
		// one thread and three replies
		expect(got).toContainEqual({ user: 'dmart', posts: 4 });
		expect(got).toContainEqual({ user: alice.shortname, posts: 3 });
	});

	it('ranks members by their readable posts this month, for a member', async () => {
		useClient(bob.token);
		const got = await fetchTopContributors(await scopesFor('member'));
		expect(got).toEqual([
			{ user: alice.shortname, posts: 3 },
			{ user: bob.shortname, posts: 1 }
		]);
		expect(got.map((c) => c.user)).not.toContain('dmart');
	});

	it('leaves out posts made before the start it is given', async () => {
		// An hour ahead of every post above: the bound is an instant (epoch ms), so this holds
		// whatever zone dmart's host runs in.
		useClient(admin);
		expect(
			await fetchTopContributors(await scopesFor('admin'), new Date(Date.now() + 60 * 60_000))
		).toEqual([]);
	});

	it('shows an anonymous reader the same, without staff-only authors', async () => {
		useClient(null);
		const got = await fetchTopContributors(await scopesFor('anonymous'));
		expect(got).toEqual([
			{ user: alice.shortname, posts: 3 },
			{ user: bob.shortname, posts: 1 }
		]);
	});
});
