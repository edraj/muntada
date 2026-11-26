// Side conversations on the live dev dmart (`ittest` space): the reply `parent` field, the
// `side_reply` notification kind, and what later tasks build on them.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The app's session, driven by hand: whoever `session.user` names is the member posting.
const sess = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		isMember: true,
		access: { canReply: () => true, canModerate: () => true }
	}
}));
vi.mock('$lib/state/session.svelte', () => sess);
// excerpts and mentions need a DOM; no part of this suite looks at them
vi.mock('$lib/markdown', async (original) => ({
	...(await original<typeof import('$lib/markdown')>()),
	excerpt: (s: string) => s,
	extractMentions: () => []
}));

import { hardDelete, moveThread } from '$lib/forum/admin/moderation';
import { layoutReplies, lineSummary } from '$lib/forum/conversations';
import { latestPage, threadStats } from '$lib/forum/threads';
import { fetchReads, isUnread, seenWriter } from '$lib/forum/reads';
import { fetchCategories } from '$lib/forum/settings';
import { createReply } from '$lib/forum/posting';
import { listReplies, listReplyIndex, repliesByName } from '$lib/forum/replies';
import { toReply, toThread } from '$lib/model/mappers';
import { threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Thread } from '$lib/model/types';
import {
	SPACE,
	content,
	freshForum,
	ittestInput,
	list,
	mk,
	reply,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

const { session } = sess;
type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let carol: U, dave: U, erin: U, mona: U;
const everyone: string[] = [];

async function member(prefix: string, role: 'member' | 'moderator' = 'member'): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

async function load(shortname: string): Promise<Thread> {
	const rec = (await list(admin, '/c/pub/general', true)).find((r) => r.shortname === shortname);
	if (!rec) throw new Error(`thread ${shortname} not found`);
	return toThread(rec);
}

const repliesOf = async (t: string) =>
	(await list(admin, `/c/pub/general/${t}`, true)).map((r) => toReply(r));

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[carol, dave, erin, mona] = await Promise.all([
		member('itsidec'),
		member('itsided'),
		member('itsidee'),
		member('itsidem', 'moderator')
	]);
}, 90_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('the parent field', () => {
	it("carol's side reply through createReply stores parent; a reply written without it reads parent null", async () => {
		const t = await thread(dave.token, 'pub', 'general', 'parent field');
		const host = await reply(erin.token, `c/pub/general/${t}`, 'host, written without parent');
		useClient(carol.token);
		session.user = { shortname: carol.shortname };
		const { post } = await createReply(await load(t), {
			body: 'a side reply',
			quoteOf: null,
			parent: host
		});
		expect(post.body.parent).toBe(host);
		const all = await repliesOf(t);
		expect(all.find((r) => r.shortname === host)!.body.parent).toBeNull();
		expect(all.find((r) => r.shortname === post.shortname)!.body.parent).toBe(host);
		expect(all.find((r) => r.shortname === post.shortname)!.owner).toBe(carol.shortname);
	});

	it('dave may create a side_reply notification in carol’s inbox (the schema accepts the kind)', async () => {
		const res = await mk(
			dave.token,
			'content',
			`notifications/${carol.shortname}`,
			'auto',
			content('notification', {
				kind: 'side_reply',
				actor: dave.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'hi',
				read: false
			})
		);
		expect(res.status, JSON.stringify(res.error)).toBe('success');
		const mine = await list(carol.token, `/notifications/${carol.shortname}`, true);
		expect(mine.some((r) => r.shortname === res.records[0].shortname)).toBe(true);
	});

	it('dave may create a quote notification in carol’s inbox (the schema accepts the kind)', async () => {
		const res = await mk(
			dave.token,
			'content',
			`notifications/${carol.shortname}`,
			'auto',
			content('notification', {
				kind: 'quote',
				actor: dave.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'hi',
				read: false
			})
		);
		expect(res.status, JSON.stringify(res.error)).toBe('success');
	});
});

describe('the reply index', () => {
	let t: string;
	let th: Thread;
	let a: string, s1: string, b: string, o: string;
	beforeAll(async () => {
		t = await thread(dave.token, 'pub', 'general', 'reply index');
		const sub = `c/pub/general/${t}`;
		a = await reply(erin.token, sub, 'a, written without parent');
		s1 = await reply(carol.token, sub, 's1', a);
		b = await reply(dave.token, sub, 'b');
		o = await reply(erin.token, sub, 'o, an orphan', 'gone');
		useClient(carol.token);
		session.user = { shortname: carol.shortname };
		th = await load(t);
	}, 60_000);

	it('listReplyIndex lists all four in light form, oldest first: parents null, a, null, gone; owners; deleted false', async () => {
		const idx = await listReplyIndex(th.ref);
		expect(idx.map((x) => x.shortname)).toEqual([a, s1, b, o]);
		expect(idx.map((x) => x.parent)).toEqual([null, a, null, 'gone']);
		expect(idx.map((x) => x.owner)).toEqual([
			erin.shortname,
			carol.shortname,
			dave.shortname,
			erin.shortname
		]);
		expect(idx.map((x) => x.deleted)).toEqual([false, false, false, false]);
		expect(idx.every((x) => x.createdAt instanceof Date && x.createdAt.getTime() > 0)).toBe(true);
	});

	it('listReplies with main { adopt: ["o"] } returns a, b and o in time order with total 3; without o adopted, a and b', async () => {
		const withO = await listReplies(th.ref, { main: { adopt: [o] } });
		expect(withO.items.map((x) => x.shortname)).toEqual([a, b, o]);
		expect(withO.total).toBe(3);
		const without = await listReplies(th.ref, { main: { adopt: [] } });
		expect(without.items.map((x) => x.shortname)).toEqual([a, b]);
		expect(without.total).toBe(2);
	});

	it('repliesByName(["s1", "a"]) returns a, then s1', async () => {
		expect((await repliesByName(th.ref, [s1, a])).map((x) => x.shortname)).toEqual([a, s1]);
		expect(await repliesByName(th.ref, [])).toEqual([]);
	});
});

describe('hard delete', () => {
	it("mona hard-deletes carol's reply with two side replies: both read parent null, the main query lists them in time order, and the index has no orphan", async () => {
		const t = await thread(dave.token, 'pub', 'general', 'hard delete');
		const sub = `c/pub/general/${t}`;
		const x = await reply(carol.token, sub, 'x');
		const s1 = await reply(dave.token, sub, 's1', x);
		const m = await reply(erin.token, sub, 'm');
		const s2 = await reply(erin.token, sub, 's2', x);
		useClient(mona.token);
		session.user = { shortname: mona.shortname };
		const th = await load(t);
		const rx = (await repliesOf(t)).find((q) => q.shortname === x)!;
		await hardDelete(rx);

		const after = await repliesOf(t);
		expect(after.map((q) => q.shortname).sort()).toEqual([s1, m, s2].sort());
		expect(after.find((q) => q.shortname === s1)!.body.parent).toBeNull();
		expect(after.find((q) => q.shortname === s2)!.body.parent).toBeNull();
		expect(after.find((q) => q.shortname === s1)!.body.body).toBe('s1');
		expect(
			(await listReplies(th.ref, { main: { adopt: [] } })).items.map((q) => q.shortname)
		).toEqual([s1, m, s2]);
		const idx = await listReplyIndex(th.ref);
		expect(idx.map((q) => q.parent)).toEqual([null, null, null]);
	}, 60_000);

	it('moveThread carries side replies with their parent (the spec: same folder)', async () => {
		const t = await thread(dave.token, 'pub', 'general', 'moved with sides');
		const sub = `c/pub/general/${t}`;
		const h = await reply(carol.token, sub, 'host');
		const s = await reply(erin.token, sub, 'side', h);
		useClient(mona.token);
		session.user = { shortname: mona.shortname };
		const lounge = ittestInput().categories.find((c) => c.key === 'lounge')!;
		await moveThread(await load(t), lounge);
		const moved = (await list(admin, `/c/mem/lounge/${t}`, true)).map((q) => toReply(q));
		expect(moved.find((q) => q.shortname === s)!.body.parent).toBe(h);
		expect(moved.find((q) => q.shortname === h)!.body.parent).toBeNull();
	}, 60_000);
});

describe('side replies count as replies', () => {
	let t: string;
	let th: Thread;
	let host: string, s1: string, s2: string;
	const ctx = () => ({ now: new Date(), joinedAt: new Date(0) });
	const names = (xs: { thread: Thread }[]) => xs.map((x) => x.thread.shortname);
	beforeAll(async () => {
		t = await thread(dave.token, 'pub', 'general', 'side counts');
		const sub = `c/pub/general/${t}`;
		host = await reply(erin.token, sub, 'host');
		s1 = await reply(dave.token, sub, 'side by dave', host);
		s2 = await reply(carol.token, sub, 'side by carol', host);
		useClient(erin.token);
		session.user = { shortname: erin.shortname };
		th = await load(t);
	}, 60_000);

	it('threadStats counts them, and the newest side reply is the last activity', async () => {
		const cat = (await fetchCategories()).find((c) => c.key === 'general')!;
		const stats = (await threadStats(cat, [th])).get(t)!;
		expect(stats.replies).toBe(3);
		const newest = (await repliesOf(t)).find((q) => q.shortname === s2)!;
		expect(stats.lastActivity.getTime()).toBe(newest.createdAt.getTime());
	});

	it('the thread stays new for erin while her record covers only the main replies, and not once seen covers all', async () => {
		const cat = (await fetchCategories()).find((c) => c.key === 'general')!;
		const isNew = async () => {
			const stats = (await threadStats(cat, [th])).get(t)!;
			const rec = (await fetchReads(erin.shortname, [threadKey(th)])).get(threadKey(th));
			return isUnread({ createdAt: th.createdAt, ...stats }, rec, ctx());
		};
		const w = seenWriter(erin.shortname);
		w.see(th, 1); // the one main reply
		await w.flush();
		expect(await isNew()).toBe(true);
		w.see(th, 3); // the side replies too
		await w.flush();
		expect(await isNew()).toBe(false);
	}, 60_000);

	it('Latest moves the thread up for a new side reply', async () => {
		const quiet = await thread(dave.token, 'pub', 'general', 'moves up');
		const quietHost = await reply(erin.token, `c/pub/general/${quiet}`, 'host');
		await thread(dave.token, 'pub', 'general', 'newer thread');
		useClient(erin.token);
		const before = names((await latestPage(['/c/pub'])).items);
		expect(before.indexOf(quiet)).toBeGreaterThan(0);
		await reply(carol.token, `c/pub/general/${quiet}`, 'a new side reply', quietHost);
		const after = names((await latestPage(['/c/pub'])).items);
		expect(after[0]).toBe(quiet);
	}, 60_000);

	it('lineSummary over one listReplyIndex call: count 2, names [carol, dave], lastActive the newest side reply', async () => {
		useClient(erin.token);
		const layout = layoutReplies(await listReplyIndex(th.ref));
		const sum = lineSummary(layout, host, null)!;
		const newest = (await repliesOf(t)).find((q) => q.shortname === s2)!;
		expect(sum.count).toBe(2);
		expect(sum.names).toEqual([carol.shortname, dave.shortname]);
		expect(sum.lastActive.getTime()).toBe(newest.createdAt.getTime());
		expect(s1).not.toBe(s2);
	});
});

describe('side reply notifications', () => {
	it("carol and erin get side_reply, the thread's owner gets reply, and dave gets nothing", async () => {
		const t = await thread(mona.token, 'pub', 'general', 'side notices');
		const sub = `c/pub/general/${t}`;
		const a = await reply(carol.token, sub, "carol's reply");
		await reply(erin.token, sub, 'erin joins', a);
		useClient(dave.token);
		session.user = { shortname: dave.shortname };
		const { post } = await createReply(await load(t), {
			body: 'dave replies',
			quoteOf: null,
			parent: a
		});
		const kinds = async (u: U) =>
			(await list(u.token, `/notifications/${u.shortname}`, true))
				.map((r) => r.attributes.payload?.body)
				.filter((b) => b?.target?.shortname === post.shortname)
				.map((b) => `${b.kind}:${b.actor}`);
		expect(await kinds(carol)).toEqual([`side_reply:${dave.shortname}`]);
		expect(await kinds(erin)).toEqual([`side_reply:${dave.shortname}`]);
		expect(await kinds(mona)).toEqual([`reply:${dave.shortname}`]);
		expect(await kinds(dave)).toEqual([]);
	});
});
