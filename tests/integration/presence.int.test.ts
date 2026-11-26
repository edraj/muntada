import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rolesForForumRole } from '$lib/model/permissions';
import { fetchOnline, removePresence, startPresence, touchPresence } from '$lib/forum/presence';
import { SPACE, content, freshForum, mk, req, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U;
let bob: U;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	alice = await registerUser('ittalice');
	bob = await registerUser('ittbob');
	for (const u of [alice, bob]) {
		await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
		const p = await mk(
			u.token,
			'content',
			`profiles/${u.shortname}`,
			'profile',
			content('profile', { displayname: u.shortname, bio: '', locale: null })
		);
		expect(p.status).toBe('success');
	}
}, 60_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('presence', () => {
	it('starting twice leaves one history row (the create)', async () => {
		useClient(alice.token);
		await startPresence(alice.shortname);
		await startPresence(alice.shortname);
		const hist = await api(admin).query({
			type: 'history',
			space_name: SPACE,
			subpath: `profiles/${alice.shortname}`,
			filter_shortnames: ['presence'],
			limit: 50
		});
		expect(hist.attributes?.total).toBe(1);
	});

	it('a touch moves updated_at forward and writes no history row', async () => {
		// Server times only: the touch is compared with the read before it, never with this clock.
		const path = `content/${SPACE}/profiles/${alice.shortname}/presence`;
		const updatedAt = async () => {
			const e = await api(admin).entry(path);
			expect(e.updated_at, JSON.stringify(e)).toBeTypeOf('string');
			return Date.parse(e.updated_at);
		};
		useClient(alice.token);
		await startPresence(alice.shortname);
		const before = await updatedAt();
		await new Promise((r) => setTimeout(r, 1100));
		expect(await touchPresence(alice.shortname)).toBe(true);
		const after = await updatedAt();
		expect(after - before).toBeGreaterThanOrEqual(1000);
		const hist = await api(admin).query({
			type: 'history',
			space_name: SPACE,
			subpath: `profiles/${alice.shortname}`,
			filter_shortnames: ['presence'],
			limit: 50
		});
		expect(hist.attributes?.total).toBe(1);
	});

	it('lists alice for a member and for an anonymous reader, until the window passes', async () => {
		useClient(bob.token);
		expect(await fetchOnline()).toContain(alice.shortname);
		useClient(null);
		expect(await fetchOnline()).toContain(alice.shortname);
		expect(await fetchOnline(new Date(Date.now() + 6 * 60_000))).not.toContain(alice.shortname);
	});

	it('a touch after removal is false and does not recreate', async () => {
		useClient(alice.token);
		await removePresence(alice.shortname);
		expect(await touchPresence(alice.shortname)).toBe(false);
		useClient(bob.token);
		expect(await fetchOnline()).not.toContain(alice.shortname);
	});

	it('a member cannot create presence in another member folder', async () => {
		const r = await mk(bob.token, 'content', `profiles/${alice.shortname}`, 'presence', {});
		expect(r.status).not.toBe('success');
	});
});
