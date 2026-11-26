/* eslint-disable @typescript-eslint/no-explicit-any */
// Edit history (quick wins §4), against the live dmart: an author's edit keeps the version it
// replaces in the same patch, a patch replaces the stored `revisions` array (never merges it), at
// most MAX_REVISIONS are kept, another member and a visitor read them on a public post, and a
// soft delete removes them with the text.
import { beforeAll, describe, expect, it } from 'vitest';
import { editPost, softDeletePost } from '$lib/forum/posting';
import { toReply, toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { MAX_REVISIONS } from '$lib/model/revisions';
import type { Reply, Thread } from '$lib/model/types';
import { SPACE, bodyOnly, freshForum, list, reply, req, thread, useClient } from './forum';
import { api, adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
const CAT = '/c/pub/general';

let alice: U, bob: U;
let threadName: string, replyName: string;

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, MEMBER);
	return u;
}

/** The stored body of a post, as the global admin reads it (no mapper in between). */
async function storedBody(subpath: string, shortname: string): Promise<any> {
	const rec = (await list(await adminToken(), subpath, true)).find(
		(x) => x.shortname === shortname
	);
	return rec?.attributes?.payload?.body;
}

async function readThread(): Promise<Thread> {
	const rec = (await list(await adminToken(), CAT, true)).find((x) => x.shortname === threadName);
	return toThread(rec);
}

async function readReply(): Promise<Reply> {
	const sub = `${CAT}/${threadName}`;
	const rec = (await list(await adminToken(), sub, true)).find((x) => x.shortname === replyName);
	return toReply(rec);
}

beforeAll(async () => {
	await freshForum();
	[alice, bob] = await Promise.all([member('itreva'), member('itrevb')]);
	threadName = await thread(alice.token, 'pub', 'general', 'First title');
	replyName = await reply(alice.token, `${CAT}/${threadName}`, 'v0');
}, 120_000);

describe('edit history', () => {
	it('an edit keeps the previous title and text, and a patch replaces the array', async () => {
		useClient(alice.token);
		const t0 = await readThread();
		expect(t0.body.revisions).toEqual([]);
		await editPost(t0, { title: 'Second title', body: 'two' });
		const t1 = await readThread();
		const created = t0.createdAt.toISOString();
		expect(t1.body.revisions).toEqual([
			{ at: created, title: 'First title', body: 'First title body' }
		]);
		expect(t1.body.edited_at).toBeTruthy();

		await editPost(t1, { body: 'three' });
		const t2 = await readThread();
		expect(t2.body.revisions).toEqual([
			{ at: created, title: 'First title', body: 'First title body' },
			{ at: t1.body.edited_at, title: 'Second title', body: 'two' }
		]);
		expect([t2.body.title, t2.body.body]).toEqual(['Second title', 'three']);

		// A shorter array replaces the stored one: merged item by item, the second would stay and
		// the first would keep its title.
		const one = { at: created, body: 'only' };
		const res = await req(
			alice.token,
			'patch',
			'content',
			CAT,
			threadName,
			bodyOnly({
				revisions: [one]
			})
		);
		expect(res.status, JSON.stringify(res)).toBe('success');
		expect((await storedBody(CAT, threadName)).revisions).toEqual([one]);
	});

	it('keeps the newest MAX_REVISIONS versions, the oldest dropped', async () => {
		useClient(alice.token);
		const edits = MAX_REVISIONS + 1;
		for (let n = 1; n <= edits; n++) await editPost(await readReply(), { body: `v${n}` });
		const r = await readReply();
		expect(r.body.body).toBe(`v${edits}`);
		// v0 … v10 were replaced; v0 was dropped
		const want = Array.from({ length: MAX_REVISIONS }, (_, i) => `v${i + 1}`);
		expect(r.body.revisions?.map((x) => x.body)).toEqual(want);
		expect(r.body.revisions?.every((x) => !('title' in x))).toBe(true);
		const stored = await storedBody(`${CAT}/${threadName}`, replyName);
		expect(stored.revisions.map((x: any) => x.body)).toEqual(want);
	});

	it('another member and a visitor read the versions of a public post', async () => {
		const path = `content/${SPACE}${CAT}/${threadName}`;
		const asBob = await api(bob.token).entry(path);
		expect(asBob.payload?.body?.revisions, JSON.stringify(asBob)).toHaveLength(1);
		const reply = (await list(bob.token, `${CAT}/${threadName}`, true)).find(
			(x) => x.shortname === replyName
		);
		expect(toReply(reply).body.revisions).toHaveLength(MAX_REVISIONS);
		const asVisitor = (await list(undefined, CAT, true)).find((x) => x.shortname === threadName);
		expect(toThread(asVisitor).body.revisions).toHaveLength(1);
	});

	it('a soft delete removes the versions with the text', async () => {
		useClient(alice.token);
		await softDeletePost(await readThread());
		await softDeletePost(await readReply());
		const t = await storedBody(CAT, threadName);
		const r = await storedBody(`${CAT}/${threadName}`, replyName);
		for (const b of [t, r]) {
			expect(b.deleted).toBe(true);
			expect(b.body ?? '').toBe('');
			expect(b).not.toHaveProperty('revisions');
		}
		// what another member reads holds none either
		const asBob = await api(bob.token).entry(`content/${SPACE}${CAT}/${threadName}`);
		expect(asBob.payload?.body).not.toHaveProperty('revisions');
	});
});
