// Mutes (quick wins §3), against the live dmart: a member's one mute list at /prefs/<member>/mutes
// is written, emptied and read back, and no other member reads it (the forum admins and
// moderators are in the privacy matrix of permissions.int.test.ts); the lists leave out an
// ignored member's threads (in the search, so pages stay full, and also when someone else's reply
// brings one up) and muted categories, while a muted category's own page still lists it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { query } from '$lib/dmart/client';
import { latestPinnedFirst, topWeekPage } from '$lib/forum/lists';
import {
	fetchMutes,
	listMutes,
	replyMuteClauses,
	saveMutes,
	withMuteClauses,
	type ListMutes
} from '$lib/forum/mutes';
import { NOT_DELETED, THREAD_ONLY, latestPage, listThreads } from '$lib/forum/threads';
import { toThread } from '$lib/model/mappers';
import { fetchCategories } from '$lib/forum/settings';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category } from '$lib/model/types';
import { SPACE, freshForum, reply, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U, carol: U;
let cats: Category[];
const SCOPES = ['/c/pub'];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}
const category = (key: string) => {
	const c = cats.find((x) => x.key === key);
	if (!c) throw new Error(`no category ${key}`);
	return c;
};
const names = (xs: { thread: { shortname: string } }[]) => xs.map((x) => x.thread.shortname);
const pause = () => new Promise((res) => setTimeout(res, 15)); // distinct created_at

// bob's threads (all newer than carol's but one), carol's, and carol's in two muted categories
let bobOld: string,
	bobNew: string[],
	carolGeneral: string[],
	carolMovable: string,
	carolMovable2: string;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob, carol] = await Promise.all([
		member('itmutea'),
		member('itmuteb'),
		member('itmutec')
	]);
	useClient(admin);
	cats = await fetchCategories();
	// bob's oldest thread gets carol's reply last: it comes up through the reply window
	bobOld = await thread(bob.token, 'pub', 'general', 'bob, old');
	await pause();
	carolGeneral = [];
	for (const t of ['carol 1', 'carol 2', 'carol 3']) {
		carolGeneral.push(await thread(carol.token, 'pub', 'general', t));
		await pause();
	}
	carolMovable = await thread(carol.token, 'pub', 'movable', 'carol in movable');
	await pause();
	carolMovable2 = await thread(carol.token, 'pub', 'movable2', 'carol in movable2');
	await pause();
	bobNew = [];
	for (const t of ['bob 1', 'bob 2', 'bob 3']) {
		bobNew.push(await thread(bob.token, 'pub', 'general', t));
		await pause();
	}
	// replies this week: the busiest threads are bob's and the muted categories'
	for (let i = 0; i < 3; i++) await reply(carol.token, `c/pub/general/${bobNew[0]}`, 'busy');
	for (let i = 0; i < 3; i++) await reply(bob.token, `c/pub/movable/${carolMovable}`, 'busy');
	await reply(bob.token, `c/pub/general/${carolGeneral[0]}`, 'once');
	await pause();
	await reply(carol.token, `c/pub/general/${bobOld}`, 'bumps bob’s old thread');
}, 180_000);

afterAll(async () => {
	for (const u of [alice, bob, carol])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('the mute list', () => {
	it('is written, changed, emptied and read back by its member', async () => {
		useClient(alice.token);
		expect(await fetchMutes(alice.shortname)).toEqual({
			list: { members: [], categories: [] },
			exists: false
		});
		await saveMutes(alice.shortname, { members: [bob.shortname], categories: ['movable'] }, false);
		expect(await fetchMutes(alice.shortname)).toEqual({
			list: { members: [bob.shortname], categories: ['movable'] },
			exists: true
		});
		// an update replaces both lists whole: an undone mute is gone, an emptied list is empty
		await saveMutes(alice.shortname, { members: [bob.shortname], categories: [] }, true);
		expect((await fetchMutes(alice.shortname)).list).toEqual({
			members: [bob.shortname],
			categories: []
		});
		await saveMutes(alice.shortname, { members: [], categories: [] }, true);
		expect((await fetchMutes(alice.shortname)).list).toEqual({ members: [], categories: [] });
		// a stale "it isn't there yet" still lands (create falls back to update)
		await saveMutes(alice.shortname, { members: [bob.shortname], categories: [] }, false);
		expect((await fetchMutes(alice.shortname)).list.members).toEqual([bob.shortname]);
	});

	it('is private: another member neither reads, lists nor overwrites it', async () => {
		useClient(carol.token);
		// read as carol, alice's record is simply not there
		expect((await fetchMutes(alice.shortname)).exists).toBe(false);
		const listed = await api(carol.token).query({
			space_name: SPACE,
			subpath: `/prefs/${alice.shortname}`,
			limit: 10
		});
		if (listed.status !== 'failed') expect(listed.records ?? []).toEqual([]);
		await expect(
			saveMutes(alice.shortname, { members: [], categories: [] }, true)
		).rejects.toBeTruthy();
		useClient(alice.token);
		expect((await fetchMutes(alice.shortname)).list.members).toEqual([bob.shortname]);
	});
});

describe('the lists with mutes', () => {
	let mutes: ListMutes;
	beforeAll(() => {
		mutes = listMutes(
			{ members: [bob.shortname], categories: ['movable', 'movable2'] },
			(k) => cats.find((c) => c.key === k),
			{ me: alice.shortname }
		);
		expect(mutes.categories.map((c) => c.key)).toEqual(['movable', 'movable2']);
	});

	it('dmart leaves them out of a search and still fills the page', async () => {
		useClient(alice.token);
		const { records } = await query({
			subpath: '/c/pub',
			filter_types: ['content'],
			search: withMuteClauses(`${THREAD_ONLY} ${NOT_DELETED}`, mutes),
			retrieve_json_payload: true,
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: 3
		});
		// bob's three newest, then the two muted categories' threads, come before carol's here
		expect(records.map((r) => toThread(r).shortname)).toEqual([...carolGeneral].reverse());

		// Latest's reply window leaves out the muted categories' replies, and only theirs
		const replies = await query({
			subpath: '/c/pub',
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: replyMuteClauses(mutes),
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: 100
		});
		const threadsOf = new Set(replies.records.map((r) => r.subpath.replace(/^\/+/, '')));
		expect([...threadsOf].sort()).toEqual(
			[bobNew[0], carolGeneral[0], bobOld].map((t) => `c/pub/general/${t}`).sort()
		);
	});

	it('Latest leaves out the ignored member’s threads and the muted categories, keeping pages full', async () => {
		useClient(alice.token);
		// without mutes, the first two are bob's newest
		const plain = await latestPage(SCOPES, { limit: 2 });
		expect(plain.items.some((x) => x.thread.owner === bob.shortname)).toBe(true);

		const page = await latestPage(SCOPES, { limit: 2, mutes });
		expect(page.items).toHaveLength(2);
		const all = names((await latestPinnedFirst(SCOPES, { mutes })).items);
		expect(all.sort()).toEqual([...carolGeneral].sort());
		// bob's old thread, which carol's reply brought up, stays out too
		expect(all).not.toContain(bobOld);
	});

	it('a category page leaves out the ignored member’s threads, and a muted category still lists', async () => {
		useClient(alice.token);
		const only = listMutes({ members: [bob.shortname], categories: ['movable'] }, () => null, {
			categories: false
		});
		const general = await listThreads(category('general'), { mutes: only });
		expect(general.threads.map((t) => t.shortname).sort()).toEqual([...carolGeneral].sort());
		// the total counts what the page leaves out as gone, so paging stays right
		expect(general.total).toBe(carolGeneral.length);
		const movable = await listThreads(category('movable'), { mutes: only });
		expect(movable.threads.map((t) => t.shortname)).toEqual([carolMovable]);
	});

	it('Top this week leaves them out too', async () => {
		useClient(alice.token);
		const plain = names(await topWeekPage(SCOPES));
		expect(plain).toContain(bobNew[0]);
		expect(plain).toContain(carolMovable);
		const top = names(await topWeekPage(SCOPES, new Date(), mutes));
		expect(top).not.toContain(bobNew[0]);
		expect(top).not.toContain(bobOld);
		expect(top).not.toContain(carolMovable);
		expect(top).not.toContain(carolMovable2);
		expect(top).toContain(carolGeneral[0]);
	});
});
