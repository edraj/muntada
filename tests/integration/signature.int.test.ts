import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rolesForForumRole } from '$lib/model/permissions';
import { SIGNATURE_MAX } from '$lib/forum/profiles';
import { SPACE, bodyOnly, content, freshForum, mk, req } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	alice = await registerUser('ittsigalice');
	await grantRoles(alice.shortname, rolesForForumRole(SPACE, 'member'));
	const p = await mk(
		alice.token,
		'content',
		`profiles/${alice.shortname}`,
		'profile',
		content('profile', { displayname: alice.shortname, bio: '', locale: null, signature: '' })
	);
	expect(p.status).toBe('success');
}, 60_000);

afterAll(async () => {
	if (alice) await req(admin, 'delete', 'user', 'users', alice.shortname, {}, 'management');
});

describe('profile signature', () => {
	const patch = (signature: string) =>
		req(
			alice.token,
			'patch',
			'content',
			`profiles/${alice.shortname}`,
			'profile',
			bodyOnly({ signature })
		);

	it('accepts the longest signature', async () => {
		const res = await patch('x'.repeat(SIGNATURE_MAX));
		expect(res.status, JSON.stringify(res)).toBe('success');
	});

	it('refuses one character more', async () => {
		const res = await patch('x'.repeat(SIGNATURE_MAX + 1));
		expect(res.status, JSON.stringify(res)).toBe('failed');
	});
});
