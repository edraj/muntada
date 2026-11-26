/* eslint-disable @typescript-eslint/no-explicit-any */
// Follow records (Daftar spec §7), against the live dev dmart: a member follows, mutes and
// follows a thread again; listFollowing reflects each state; another member cannot read the folder.
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureFollowing, getFollow, listFollowing, setFollow } from '$lib/forum/follows';
import { toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Thread } from '$lib/model/types';
import { SPACE, freshForum, list, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');

let alice: U, bob: U;
let t: Thread;

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, MEMBER);
	return u;
}

beforeAll(async () => {
	await freshForum();
	[alice, bob] = await Promise.all([member('itfola'), member('itfolb')]);
	const admin = await adminToken();
	const shortname = await thread(bob.token, 'pub', 'general', 'Follow me');
	const res = await api(admin).query({
		space_name: SPACE,
		subpath: '/c/pub/general',
		exact_subpath: true,
		retrieve_json_payload: true,
		limit: 100
	});
	const rec = res.records.find((r: any) => r.shortname === shortname);
	t = toThread(rec);
	expect(t.uuid).not.toBe('');
}, 120_000);

describe('follow records', () => {
	it('follow, mute and follow again, each reflected by getFollow and listFollowing', async () => {
		useClient(alice.token);
		expect(await getFollow(alice.shortname, t)).toBeNull();
		expect(await listFollowing(alice.shortname)).toEqual([]);

		await setFollow(alice.shortname, t, 'following');
		expect((await getFollow(alice.shortname, t))?.state).toBe('following');
		const followed = await listFollowing(alice.shortname);
		expect(followed.map((f) => f.threadSubpath)).toEqual([`${t.ref.subpath}/${t.ref.shortname}`]);

		await setFollow(alice.shortname, t, 'muted');
		expect((await getFollow(alice.shortname, t))?.state).toBe('muted');
		expect(await listFollowing(alice.shortname)).toEqual([]);

		await ensureFollowing(alice.shortname, t); // a mute stays
		expect((await getFollow(alice.shortname, t))?.state).toBe('muted');

		await setFollow(alice.shortname, t, 'following');
		expect((await getFollow(alice.shortname, t))?.state).toBe('following');
		expect(await listFollowing(alice.shortname)).toHaveLength(1);
	});

	it('ensureFollowing creates a following record when there is none', async () => {
		useClient(bob.token);
		await ensureFollowing(bob.shortname, t);
		expect((await getFollow(bob.shortname, t))?.state).toBe('following');
	});

	it("another member cannot query a member's follows", async () => {
		const res = await api(bob.token).query({
			space_name: SPACE,
			subpath: `/follows/${alice.shortname}`,
			exact_subpath: true,
			retrieve_json_payload: true,
			limit: 100
		});
		const seen = res.status === 'success' ? (res.records ?? []) : [];
		expect(seen).toEqual([]);
		// as the global admin the record really is there, so the empty answer is a refusal
		const asAdmin = await list(await adminToken(), `/follows/${alice.shortname}`, true);
		expect(asAdmin.length).toBe(1);
	});
});
