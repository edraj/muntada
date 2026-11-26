// The welcome checklist's first-post step on the dev dmart (src/lib/forum/welcome.ts hasPosted):
// a member asking about themself, in their own scopes, finds their live thread or reply (one
// aggregation per scope: a query at /c finds nothing for a member), and nothing for a deleted one.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasPosted } from '$lib/forum/welcome';
import { rolesForForumRole } from '$lib/model/permissions';
import { SPACE, bodyOnly, freshForum, list, reply, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let quiet: U, replier: U, starter: U, gone: U;
/** A member's scopes (Access.scopes): the public and members' tiers. */
const SCOPES = ['/c/pub', '/c/mem'];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[quiet, replier, starter, gone] = await Promise.all(
		['itwq', 'itwr', 'itws', 'itwg'].map((p) => member(p))
	);
	// starter: one thread in the public tier; replier: one reply in the members' tier
	await thread(starter.token, 'pub', 'general', 'w1');
	const m1 = await thread(starter.token, 'mem', 'lounge', 'w2');
	await reply(replier.token, `c/mem/lounge/${m1}`);
	// gone: a thread of theirs, deleted (soft, as the app deletes)
	const g1 = await thread(gone.token, 'pub', 'general', 'w3');
	const r = (await list(admin, 'c/pub/general', true)).find((x) => x.shortname === g1);
	const res = await req(gone.token, 'update', 'content', 'c/pub/general', g1, {
		...bodyOnly({ ...r!.attributes.payload.body, deleted: true, body: '' })
	});
	expect(res.status).toBe('success');
}, 180_000);

afterAll(async () => {
	for (const u of [quiet, replier, starter, gone])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('hasPosted on the dev dmart', () => {
	it('is false for a member with no post', async () => {
		useClient(quiet.token);
		expect(await hasPosted(quiet.shortname, SCOPES)).toBe(false);
	});

	it('finds a member’s own thread, and their own reply in the members’ tier', async () => {
		useClient(starter.token);
		expect(await hasPosted(starter.shortname, SCOPES)).toBe(true);
		useClient(replier.token);
		expect(await hasPosted(replier.shortname, SCOPES)).toBe(true);
		// only in the scopes it is given
		expect(await hasPosted(replier.shortname, ['/c/pub'])).toBe(false);
	});

	it('does not count a deleted post, nor anything without scopes', async () => {
		useClient(gone.token);
		expect(await hasPosted(gone.shortname, SCOPES)).toBe(false);
		useClient(starter.token);
		expect(await hasPosted(starter.shortname, [])).toBe(false);
	});
});
