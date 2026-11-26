// Read records on the live dev dmart: alice's seenWriter, fetchReads, and a thread move.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moveThreadTree } from '$lib/dmart/tree';
import { fetchReads, seenWriter } from '$lib/forum/reads';
import { toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { threadKey } from '$lib/model/paths';
import type { Thread } from '$lib/model/types';
import { SPACE, freshForum, list, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	alice = await registerUser('ittalice');
	await grantRoles(alice.shortname, rolesForForumRole(SPACE, 'member'));
}, 60_000);

afterAll(async () => {
	if (alice) await req(admin, 'delete', 'user', 'users', alice.shortname, {}, 'management');
});

/** The thread as dmart holds it now (read as the global admin). */
async function load(category: string, shortname: string): Promise<Thread> {
	const recs = await list(admin, `/c/pub/${category}`, true);
	const rec = recs.find((r) => r.shortname === shortname);
	if (!rec) throw new Error(`thread ${shortname} not found in ${category}`);
	return toThread(rec);
}

const stored = async (key: string) =>
	(await list(admin, `/reads/${alice.shortname}`, true)).find((r) => r.shortname === key);

describe('read records', () => {
	it('creates the record, patches it upward, and fetchReads finds only what exists', async () => {
		const short = await thread(alice.token, 'pub', 'general', 'readable');
		const t = await load('general', short);
		const key = threadKey(t);
		expect(key).toMatch(/^[0-9a-f]{32}$/);

		useClient(alice.token);
		const w = seenWriter(alice.shortname);
		w.see(t, 3);
		await w.flush();
		let rec = await stored(key);
		expect(rec.attributes.payload.body).toMatchObject({
			seen: 3,
			thread_subpath: `/c/pub/general/${short}`
		});

		w.see(t, 7);
		w.see(t, 5);
		await w.flush();
		rec = await stored(key);
		expect(rec.attributes.payload.body.seen).toBe(7);

		// a second writer (a new session) never lowers it
		const w2 = seenWriter(alice.shortname);
		w2.see(t, 2);
		await w2.flush();
		expect((await stored(key)).attributes.payload.body.seen).toBe(7);

		const got = await fetchReads(alice.shortname, [key, 'missing']);
		expect([...got.keys()]).toEqual([key]);
		expect(got.get(key)).toMatchObject({ seen: 7, threadSubpath: `/c/pub/general/${short}` });
	});

	it('a move keeps the uuid and the record', async () => {
		const short = await thread(alice.token, 'pub', 'movable', 'to move');
		const before = await load('movable', short);
		const key = threadKey(before);

		useClient(alice.token);
		const w = seenWriter(alice.shortname);
		w.see(before, 2);
		await w.flush();

		// staff move: the global admin
		useClient(admin);
		await moveThreadTree(
			{ tier: 'pub', category: 'movable', thread: short },
			{ tier: 'pub', category: 'movable2' }
		);
		const after = await load('movable2', short);
		expect(after.ref.subpath).toBe('/c/pub/movable2');
		expect(threadKey(after)).toBe(key);

		useClient(alice.token);
		const got = await fetchReads(alice.shortname, [threadKey(after)]);
		expect(got.get(key)?.seen).toBe(2);

		// the writer refreshes the subpath when the thread's differs
		w.see(after, 2);
		await w.flush();
		expect((await stored(key)).attributes.payload.body.thread_subpath).toBe(
			`/c/pub/movable2/${short}`
		);
	});
});
