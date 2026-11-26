// Posts per author on the dev dmart (src/lib/forum/postCounts.ts): live threads plus live
// replies, grouped by owner, in one query per scope however many authors are asked about.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import {
	cachedPostCount,
	forgetPostCounts,
	postCounts,
	primePostCounts
} from '$lib/forum/postCounts';
import { rolesForForumRole } from '$lib/model/permissions';
import { SPACE, bodyOnly, freshForum, list, reply, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U, carol: U;
const SCOPES = ['/c/pub', '/c/mem'];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

async function softDelete(token: string, subpath: string, shortname: string): Promise<void> {
	const r = (await list(admin, subpath, true)).find((x) => x.shortname === shortname);
	if (!r) throw new Error(`${subpath}/${shortname} not found`);
	const p = r.attributes.payload;
	const res = await req(token, 'update', 'content', subpath, shortname, {
		...bodyOnly({ ...p.body, deleted: true, body: '' })
	});
	expect(res.status).toBe('success');
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob, carol] = await Promise.all([member('itpca'), member('itpcb'), member('itpcc')]);
	// alice: 2 threads and 3 replies in pub, 1 thread and 1 reply in mem: 7
	const a1 = await thread(alice.token, 'pub', 'general', 'a1');
	await thread(alice.token, 'pub', 'movable', 'a2');
	const m1 = await thread(alice.token, 'mem', 'lounge', 'a3');
	await reply(alice.token, `c/pub/general/${a1}`);
	await reply(alice.token, `c/pub/general/${a1}`);
	await reply(alice.token, `c/pub/general/${a1}`);
	await reply(alice.token, `c/mem/lounge/${m1}`);
	// bob: 1 thread; a deleted reply doesn't count: 1
	const b1 = await thread(bob.token, 'pub', 'general', 'b1');
	const gone = await reply(bob.token, `c/pub/general/${b1}`);
	await softDelete(bob.token, `c/pub/general/${b1}`, gone);
	// carol: 2 replies; a deleted thread doesn't count: 2
	await reply(carol.token, `c/pub/general/${b1}`);
	await reply(carol.token, `c/mem/lounge/${m1}`);
	const c1 = await thread(carol.token, 'pub', 'movable', 'c1');
	await softDelete(carol.token, 'c/pub/movable', c1);
}, 180_000);

afterAll(async () => {
	for (const u of [alice, bob, carol])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

/** The queries `run` sent. */
async function counted<T>(run: () => Promise<T>): Promise<{ out: T; queries: unknown[] }> {
	vi.mocked(query).mockClear();
	const out = await run();
	return { out, queries: vi.mocked(query).mock.calls.map(([q]) => q) };
}

describe('postCounts on the dev dmart', () => {
	it('counts one author in one query per scope', async () => {
		useClient(bob.token);
		const { out, queries } = await counted(() => postCounts([alice.shortname], SCOPES));
		expect(out).toEqual(new Map([[alice.shortname, 7]]));
		expect(queries).toHaveLength(SCOPES.length);
	});

	it('counts three authors in the same queries, live threads plus live replies', async () => {
		useClient(bob.token);
		const users = [alice.shortname, bob.shortname, carol.shortname];
		const { out, queries } = await counted(() => postCounts(users, SCOPES));
		expect(out).toEqual(
			new Map([
				[alice.shortname, 7],
				[bob.shortname, 1],
				[carol.shortname, 2]
			])
		);
		expect(queries).toHaveLength(SCOPES.length);
	});

	it('counts only in the scopes it is given', async () => {
		useClient(bob.token);
		expect(await postCounts([alice.shortname, carol.shortname], ['/c/pub'])).toEqual(
			new Map([
				[alice.shortname, 5],
				[carol.shortname, 1]
			])
		);
	});

	it('an author with no posts counts 0; a name that is not a username is never sent', async () => {
		useClient(bob.token);
		const { out, queries } = await counted(() =>
			postCounts(['nobody_here', 'a b|c', 'x:y'], SCOPES)
		);
		expect(out).toEqual(new Map([['nobody_here', 0]]));
		expect(queries).toHaveLength(SCOPES.length);
		for (const q of queries as { search: string }[]) expect(q.search).not.toMatch(/a b|x:y/);
	});

	it('primePostCounts fills cachedPostCount and skips authors it already holds', async () => {
		useClient(bob.token);
		forgetPostCounts();
		expect(cachedPostCount(alice.shortname)).toBeUndefined();
		vi.mocked(query).mockClear();
		primePostCounts([alice.shortname, bob.shortname], SCOPES);
		await vi.waitFor(() => {
			expect(cachedPostCount(alice.shortname)).toBe(7);
			expect(cachedPostCount(bob.shortname)).toBe(1);
		});
		expect(vi.mocked(query)).toHaveBeenCalledTimes(SCOPES.length);

		vi.mocked(query).mockClear();
		primePostCounts([alice.shortname, bob.shortname, carol.shortname], SCOPES);
		await vi.waitFor(() => expect(cachedPostCount(carol.shortname)).toBe(2));
		// one query per scope, for carol alone
		const sent = vi.mocked(query).mock.calls.map(([q]) => q.search ?? '');
		expect(sent).toHaveLength(SCOPES.length);
		for (const s of sent) {
			expect(s).toContain(carol.shortname);
			expect(s).not.toContain(alice.shortname);
		}
		expect(cachedPostCount(alice.shortname)).toBe(7);
	});

	it('primePostCounts reads again for other scopes', async () => {
		useClient(bob.token);
		forgetPostCounts();
		primePostCounts([alice.shortname], SCOPES);
		await vi.waitFor(() => expect(cachedPostCount(alice.shortname)).toBe(7));
		primePostCounts([alice.shortname], ['/c/pub']);
		await vi.waitFor(() => expect(cachedPostCount(alice.shortname)).toBe(5));
	});
});
