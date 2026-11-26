/* eslint-disable @typescript-eslint/no-explicit-any */
// Staff tree operations against the live dev dmart, run with the forum's own roles
// (a moderator for thread moves/deletes, a forum admin for tier moves).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { create, move } from '$lib/dmart/client';
import { deleteThreadTree, moveCategoryTier, moveThreadTree } from '$lib/dmart/tree';
import { rolesForForumRole } from '$lib/model/permissions';
import {
	SPACE,
	attachments,
	content,
	freshForum,
	ittestInput,
	list,
	mk,
	reaction,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let m1: U, m2: U, mod: U, fa: U;
const names = (recs: any[]) => recs.map((r) => r.shortname).sort();
const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
const category = (key: string) => ittestInput().categories.find((c) => c.key === key)!;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[m1, m2, mod, fa] = await Promise.all([
		registerUser('ittm'),
		registerUser('ittm'),
		registerUser('ittmod'),
		registerUser('ittadm')
	]);
	await grantRoles(m1.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(m2.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(mod.shortname, rolesForForumRole(SPACE, 'moderator'));
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
}, 60_000);

afterAll(async () => {
	for (const u of [m1, m2, mod, fa])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

/** A thread by m1 in pub/<cat> with three replies; m2 reacts to the second reply and m1 to the thread. */
async function busyThread(cat = 'general') {
	const t = await thread(m1.token, 'pub', cat, 'busy');
	const at = `c/pub/${cat}/${t}`;
	const replies = [
		await reply(m1.token, at, 'one'),
		await reply(m2.token, at, 'two'),
		await reply(m1.token, at, 'three')
	];
	ok(await reaction(m2.token, m2.shortname, `${at}/${replies[1]}`));
	ok(await reaction(m1.token, m1.shortname, at));
	// control: with their parents in place, both reactions are listed
	expect(await attachments(admin, `/${at}`)).toHaveLength(2);
	return { t, replies };
}

/**
 * dmart hides an attachment whose parent record is not at its address, even from the global
 * admin, so "no attachment left at an old address" can only be observed once records live there
 * again: recreate the thread and everything under it (paths relative to the thread, e.g. 'r1',
 * 'r1/x') under the same shortnames, look, then delete the stand-ins.
 */
async function expectNoAttachmentsAt(categoryPath: string, t: string, under: string[]) {
	const made: [string, string][] = [];
	try {
		ok(
			await mk(admin, 'content', categoryPath, t, content('thread_discussion', threadBody('ghost')))
		);
		made.push([categoryPath, t]);
		const byDepth = [...under].sort((a, b) => a.split('/').length - b.split('/').length);
		for (const rel of byDepth) {
			const parts = rel.split('/');
			const sn = parts.pop()!;
			const sp = [categoryPath, t, ...parts].join('/');
			ok(
				await mk(
					admin,
					'content',
					sp,
					sn,
					content('reply', { body: 'ghost', quote_of: null, deleted: false })
				)
			);
			made.push([sp, sn]);
		}
		expect(await attachments(admin, `/${categoryPath}/${t}`)).toEqual([]);
	} finally {
		for (const [sp, sn] of made.reverse()) await req(admin, 'delete', 'content', sp, sn);
	}
}

async function expectMoved(
	t: string,
	replies: string[],
	fromCat: string,
	to: string,
	deeper: string[] = []
) {
	const from = `/c/pub/${fromCat}/${t}`;
	// the old replies subpath is empty, the new one has every reply
	expect(await list(admin, from, true)).toEqual([]);
	expect(names(await list(admin, `${to}/${t}`, true))).toEqual([...replies].sort());
	// the thread itself moved
	expect(names(await list(admin, `/c/pub/${fromCat}`, true))).not.toContain(t);
	expect(names(await list(admin, to, true))).toContain(t);
	// nothing is left at the old address, not even hidden attachments
	expect(await list(admin, from)).toEqual([]);
	await expectNoAttachmentsAt(`c/pub/${fromCat}`, t, [...replies, ...deeper]);
	// the reply's reaction is readable (by a member) at its new attachment subpath
	expect(names(await attachments(m1.token, `${to}/${t}/${replies[1]}`, true))).toEqual([
		`${m2.shortname}_like`
	]);
	// and so is the thread's own reaction
	expect(names(await attachments(m1.token, `${to}/${t}`, true))).toEqual([`${m1.shortname}_like`]);
}

describe('moveThreadTree', () => {
	it('moves a thread with its 3 replies and their reactions', async () => {
		const { t, replies } = await busyThread();
		useClient(mod.token);
		const progress: [number, number][] = [];
		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: t },
			{ tier: 'mem', category: 'lounge' },
			(done, total) => progress.push([done, total])
		);
		await expectMoved(t, replies, 'general', '/c/mem/lounge');
		expect(progress.at(-1)).toEqual([4, 4]);
		// moved out of a public tier: anonymous no longer sees it
		expect(await list(undefined, `/c/mem/lounge/${t}`)).toEqual([]);
	});

	it('resumes a move that stopped after the thread entry', async () => {
		const { t, replies } = await busyThread();
		useClient(mod.token);
		// simulate a crash: the thread moved, its replies did not
		await move(
			'content',
			{ subpath: '/c/pub/general', shortname: t },
			{ subpath: '/c/mem/lounge', shortname: t }
		);
		expect(names(await list(admin, `/c/pub/general/${t}`, true))).toEqual([...replies].sort());
		// Pinned dmart behaviour: moving an entry carries every attachment under its subpath,
		// its own and its replies' (a prefix match), but not the reply entries themselves.
		expect(names(await attachments(admin, `/c/mem/lounge/${t}`, true))).toEqual([
			`${m1.shortname}_like`
		]);
		expect(await attachments(admin, `/c/pub/general/${t}`)).toEqual([]);
		// So mid-move a reply's reaction is already at the new address, where dmart hides it
		// (an attachment is served only with its parent record) until the reply arrives.
		expect(await attachments(admin, `/c/mem/lounge/${t}/${replies[1]}`, true)).toEqual([]);

		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: t },
			{ tier: 'mem', category: 'lounge' }
		);
		await expectMoved(t, replies, 'general', '/c/mem/lounge');

		// and running it once more is a no-op
		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: t },
			{ tier: 'mem', category: 'lounge' }
		);
		await expectMoved(t, replies, 'general', '/c/mem/lounge');
	});
});

describe('deleteThreadTree', () => {
	it('leaves nothing under the thread, and nothing else is touched', async () => {
		const { t, replies } = await busyThread();
		const neighbour = await thread(m2.token, 'pub', 'general', 'neighbour');
		const at = `c/pub/general/${t}`;
		ok(
			await mk(m2.token, 'json', at, `vote_${m2.shortname}`, {
				payload: { content_type: 'json', body: { options: ['a'] } }
			})
		);
		useClient(mod.token);
		await deleteThreadTree({ tier: 'pub', category: 'general', thread: t });

		expect(await list(admin, `/${at}`)).toEqual([]);
		expect((await api(admin).entry(`content/${SPACE}/${at}`)).status).toBe('failed');
		// the attachments went too (the vote and both reactions)
		await expectNoAttachmentsAt('c/pub/general', t, replies);
		expect(names(await list(admin, '/c/pub/general', true))).toContain(neighbour);

		// running it again is a no-op, not an error
		await deleteThreadTree({ tier: 'pub', category: 'general', thread: t });
	});
});

describe('moveCategoryTier', () => {
	it('pub → mem: anonymous loses access, members keep it', async () => {
		const cat = category('movable');
		const { t, replies } = await busyThread('movable');
		expect(names(await list(undefined, '/c/pub/movable', true))).toContain(t);

		useClient(fa.token);
		const progress: [number, number][] = [];
		await moveCategoryTier(cat, 'mem', (d, n) => progress.push([d, n]));

		await expectMoved(t, replies, 'movable', '/c/mem/movable');
		expect(progress.at(-1)?.[0]).toBe(progress.at(-1)?.[1]);
		// anonymous: gone from both tiers
		expect(await list(undefined, '/c/pub/movable')).toEqual([]);
		expect(await list(undefined, '/c/mem/movable')).toEqual([]);
		expect((await api().entry(`content/${SPACE}/c/mem/movable/${t}`)).status).toBe('failed');
		// members: still there, with the replies
		expect(names(await list(m2.token, '/c/mem/movable', true))).toEqual([t]);
		expect(names(await list(m2.token, `/c/mem/movable/${t}`, true))).toEqual([...replies].sort());
		// the old folder is gone, the new one keeps the post-type policy, the category says mem
		expect((await api(admin).entry(`folder/${SPACE}/c/pub/movable`)).status).toBe('failed');
		const folder = await api(admin).entry(`folder/${SPACE}/c/mem/movable`);
		expect(folder.payload.body).toEqual({
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_discussion']
		});
		expect((await api().entry(`content/${SPACE}/categories/movable`)).payload.body.tier).toBe(
			'mem'
		);
	});

	it('resumes a tier move that stopped halfway', async () => {
		const cat = category('movable2');
		const a = await busyThread('movable2');
		const b = await busyThread('movable2');
		useClient(fa.token);
		// simulate a crash: target folder made, thread a fully moved, thread b's entry only
		await create('folder', '/c/mem', 'movable2', {
			is_active: true,
			payload: {
				content_type: 'json',
				body: {
					content_resource_types: ['content'],
					content_schema_shortnames: ['thread_discussion']
				}
			}
		});
		await moveThreadTree(
			{ tier: 'pub', category: 'movable2', thread: a.t },
			{ tier: 'mem', category: 'movable2' }
		);
		await move(
			'content',
			{ subpath: '/c/pub/movable2', shortname: b.t },
			{ subpath: '/c/mem/movable2', shortname: b.t }
		);

		await moveCategoryTier(cat, 'mem');

		await expectMoved(a.t, a.replies, 'movable2', '/c/mem/movable2');
		await expectMoved(b.t, b.replies, 'movable2', '/c/mem/movable2');
		expect(await list(admin, '/c/pub/movable2')).toEqual([]);
		expect((await api(admin).entry(`folder/${SPACE}/c/pub/movable2`)).status).toBe('failed');
		expect((await api().entry(`content/${SPACE}/categories/movable2`)).payload.body.tier).toBe(
			'mem'
		);
	});
});

describe('the stand-in check sees hidden attachments', () => {
	it('a reply reaction hidden mid-move shows once a record is at its parent address', async () => {
		const { t, replies } = await busyThread();
		useClient(mod.token);
		await move(
			'content',
			{ subpath: '/c/pub/general', shortname: t },
			{ subpath: '/c/mem/lounge', shortname: t }
		);
		const hidden = `/c/mem/lounge/${t}/${replies[1]}`;
		expect(await attachments(admin, hidden, true)).toEqual([]);
		// the real reply arrives (what the resume does): the reaction becomes visible again
		await move(
			'content',
			{ subpath: `/c/pub/general/${t}`, shortname: replies[1] },
			{ subpath: `/c/mem/lounge/${t}`, shortname: replies[1] }
		);
		expect(names(await attachments(admin, hidden, true))).toEqual([`${m2.shortname}_like`]);
		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: t },
			{ tier: 'mem', category: 'lounge' }
		);
		await expectMoved(t, replies, 'general', '/c/mem/lounge');
	});
});

describe('content deeper than a reply (dmart allows it below a category folder)', () => {
	/** busyThread, plus a member post under the first reply and a schema-less one under that. */
	async function deepThread(cat: string) {
		const { t, replies } = await busyThread(cat);
		const at = `c/pub/${cat}/${t}`;
		const x = await reply(m2.token, `${at}/${replies[0]}`, 'under a reply');
		const res = await mk(m1.token, 'content', `${at}/${replies[0]}/${x}`, 'auto', {
			payload: { content_type: 'json', body: { note: 'no schema, two levels down' } }
		});
		ok(res);
		const y: string = res.records[0].shortname;
		ok(await reaction(m2.token, m2.shortname, `${at}/${replies[0]}/${x}`));
		return { t, replies, x, y, deeper: [`${replies[0]}/${x}`, `${replies[0]}/${x}/${y}`] };
	}

	it('moveCategoryTier still completes and carries them along', async () => {
		const cat = category('movable3');
		const { t, replies, x, y, deeper } = await deepThread('movable3');
		useClient(fa.token);
		await moveCategoryTier(cat, 'mem');

		await expectMoved(t, replies, 'movable3', '/c/mem/movable3', deeper);
		expect(await list(admin, '/c/pub/movable3')).toEqual([]);
		const at = `/c/mem/movable3/${t}/${replies[0]}`;
		expect(names(await list(admin, at, true))).toEqual([x]);
		expect(names(await list(admin, `${at}/${x}`, true))).toEqual([y]);
		expect(names(await attachments(m1.token, `${at}/${x}`, true))).toEqual([
			`${m2.shortname}_like`
		]);
		expect((await api(admin).entry(`folder/${SPACE}/c/pub/movable3`)).status).toBe('failed');
		expect((await api().entry(`content/${SPACE}/categories/movable3`)).payload.body.tier).toBe(
			'mem'
		);
	});

	it('deleteThreadTree leaves nothing under the thread', async () => {
		const { t, replies, deeper } = await deepThread('general');
		useClient(mod.token);
		await deleteThreadTree({ tier: 'pub', category: 'general', thread: t });
		expect(await list(admin, `/c/pub/general/${t}`)).toEqual([]);
		expect((await api(admin).entry(`content/${SPACE}/c/pub/general/${t}`)).status).toBe('failed');
		await expectNoAttachmentsAt('c/pub/general', t, [...replies, ...deeper]);
	});
});

describe('member locks do not stop staff tree operations (review A-C1)', () => {
	/** `PUT /managed/lock/…` as `token`: dmart lets anyone holding update lock an entry. */
	const lock = async (token: string, subpath: string, shortname: string) =>
		(await api(token).raw('PUT', `/managed/lock/content/${SPACE}/${subpath}/${shortname}`)).json();

	it('a member locks their own thread and reply; moveCategoryTier (forum admin) still completes', async () => {
		// `movable` sits in mem since the tier move above
		expect((await api(admin).entry(`content/${SPACE}/categories/movable`)).payload.body.tier).toBe(
			'mem'
		);
		const t = await thread(m1.token, 'mem', 'movable', 'locked by its author');
		const r = await reply(m2.token, `c/mem/movable/${t}`, 'locked reply');
		ok(await lock(m1.token, 'c/mem/movable', t));
		ok(await lock(m2.token, `c/mem/movable/${t}`, r));
		// control: without force, a staff write is refused while the author holds the lock
		const refused = await req(fa.token, 'delete', 'content', 'c/mem/movable', t);
		expect(refused.status).toBe('failed');

		useClient(fa.token);
		await moveCategoryTier(category('movable'), 'memstaff');

		expect(names(await list(admin, '/c/memstaff/movable', true))).toContain(t);
		expect(names(await list(admin, `/c/memstaff/movable/${t}`, true))).toEqual([r]);
		expect(await list(admin, '/c/mem/movable')).toEqual([]);
		expect((await api(admin).entry(`folder/${SPACE}/c/mem/movable`)).status).toBe('failed');
		expect((await api().entry(`content/${SPACE}/categories/movable`)).payload.body.tier).toBe(
			'memstaff'
		);
	}, 60_000);

	it('a moderator moves a member-locked thread into an existing category (no folder write)', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'locked, then moved');
		const r = await reply(m1.token, `c/pub/general/${t}`, 'locked reply');
		ok(await lock(m1.token, 'c/pub/general', t));
		ok(await lock(m1.token, `c/pub/general/${t}`, r));
		useClient(mod.token);
		await moveThreadTree(
			{ tier: 'pub', category: 'general', thread: t },
			{ tier: 'mem', category: 'lounge' }
		);
		expect(names(await list(admin, '/c/mem/lounge', true))).toContain(t);
		expect(names(await list(admin, `/c/mem/lounge/${t}`, true))).toEqual([r]);
		expect(await list(admin, `/c/pub/general/${t}`)).toEqual([]);
		// and deletes it, locks and all
		ok(await lock(m1.token, 'c/mem/lounge', t));
		await deleteThreadTree({ tier: 'mem', category: 'lounge', thread: t });
		expect((await api(admin).entry(`content/${SPACE}/c/mem/lounge/${t}`)).status).toBe('failed');
	}, 60_000);
});
