/* eslint-disable @typescript-eslint/no-explicit-any */
// Saved posts (quick wins §1), against the live dmart: a member saves a thread and a reply, lists
// them newest first a page at a time, finds them as they are now (a deleted one is no longer
// available), and unsaves them; another member can neither list, read nor write the folder.
import { beforeAll, describe, expect, it } from 'vitest';
import { listSaved, savedKeys, savedPage, setSaved, unsave } from '$lib/forum/saved';
import { softDeletePost } from '$lib/forum/posting';
import { toReply, toThread } from '$lib/model/mappers';
import { threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Reply, Thread } from '$lib/model/types';
import { SPACE, content, failure, freshForum, list, mk, reply, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
/** What a member reads: the forum's public and members-only tiers. */
const SCOPES = ['/c/pub', '/c/mem'];

let alice: U, bob: U;
let t: Thread, r: Reply;

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, MEMBER);
	return u;
}

beforeAll(async () => {
	await freshForum();
	[alice, bob] = await Promise.all([member('itsava'), member('itsavb')]);
	const admin = await adminToken();
	const shortname = await thread(bob.token, 'pub', 'general', 'Worth keeping');
	const sub = `/c/pub/general/${shortname}`;
	const name = await reply(bob.token, sub, 'A reply worth keeping');
	t = toThread((await list(admin, '/c/pub/general', true)).find((x) => x.shortname === shortname));
	r = toReply((await list(admin, sub, true)).find((x) => x.shortname === name));
	expect(t.uuid).not.toBe('');
	expect(r.uuid).not.toBe('');
}, 120_000);

describe('saved posts', () => {
	it('a member saves a thread and a reply, and lists them newest first, a page at a time', async () => {
		useClient(alice.token);
		expect((await savedKeys(alice.shortname)).size).toBe(0);
		expect(await listSaved(alice.shortname)).toEqual({ records: [], total: 0 });

		await setSaved(alice.shortname, t, true);
		await new Promise((res) => setTimeout(res, 20)); // a later created_at for the reply's
		await setSaved(alice.shortname, r, true);
		// saving a saved post again is a success, not a second record
		await setSaved(alice.shortname, r, true);

		expect(await savedKeys(alice.shortname)).toEqual(new Set([threadKey(t), threadKey(r)]));
		const all = await listSaved(alice.shortname);
		expect(all.total).toBe(2);
		expect(all.records.map((x) => [x.key, x.kind, x.postSubpath, x.postShortname])).toEqual([
			[threadKey(r), 'reply', r.ref.subpath, r.shortname],
			[threadKey(t), 'thread', t.ref.subpath, t.shortname]
		]);
		const second = await listSaved(alice.shortname, 1, 1);
		expect(second.records.map((x) => x.key)).toEqual([threadKey(t)]);
	});

	it('finds the saved posts as they are now: the reply with its thread’s title', async () => {
		useClient(alice.token);
		const p = await savedPage(alice.shortname, SCOPES);
		expect(p.next).toBeNull();
		expect(p.items.map((x) => x.post?.kind)).toEqual(['reply', 'thread']);
		expect(p.items[0].post).toMatchObject({
			kind: 'reply',
			title: 'Worth keeping',
			category: 'general',
			reply: { shortname: r.shortname, owner: bob.shortname }
		});
		expect(p.items[1].post).toMatchObject({ kind: 'thread', thread: { shortname: t.shortname } });
	});

	it('a deleted post is no longer available, and is unsaved by its key', async () => {
		useClient(bob.token);
		await softDeletePost(r);
		useClient(alice.token);
		const p = await savedPage(alice.shortname, SCOPES);
		expect(p.items.map((x) => x.post?.kind ?? null)).toEqual([null, 'thread']);
		await unsave(alice.shortname, p.items[0].record.key);
		await unsave(alice.shortname, p.items[0].record.key); // already gone: still a success
		expect(await savedKeys(alice.shortname)).toEqual(new Set([threadKey(t)]));
	});

	it("another member can neither list, read nor write a member's saved posts", async () => {
		const folder = `saved/${alice.shortname}`;
		const res = await api(bob.token).query({
			space_name: SPACE,
			subpath: `/${folder}`,
			exact_subpath: true,
			retrieve_json_payload: true,
			limit: 100
		});
		expect(res.status === 'success' ? (res.records ?? []) : []).toEqual([]);
		const read = await api(bob.token).entry(`content/${SPACE}/${folder}/${threadKey(t)}`);
		expect(read.status).toBe('failed');
		const write = await mk(
			bob.token,
			'content',
			folder,
			'0123456789abcdef0123456789abcdef',
			content('saved_record', {
				post_subpath: t.ref.subpath,
				post_shortname: t.shortname,
				kind: 'thread',
				saved_at: new Date().toISOString()
			})
		);
		expect(write.status).toBe('failed');
		expect(failure(write).code).toBe(401);
		// as the global admin the record really is there, so the empty answers are refusals
		const asAdmin = await list(await adminToken(), `/${folder}`, true);
		expect(asAdmin.map((x: any) => x.shortname)).toEqual([threadKey(t)]);
	});

	it('a member unsaves', async () => {
		useClient(alice.token);
		await setSaved(alice.shortname, t, false);
		await setSaved(alice.shortname, t, false); // already gone: still a success
		expect((await savedKeys(alice.shortname)).size).toBe(0);
		expect((await savedPage(alice.shortname, SCOPES)).items).toEqual([]);
	});
});
