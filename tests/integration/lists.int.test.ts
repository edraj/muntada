// The list queries on the live dev dmart: top this week, active today, following,
// and the scopes a custom role adds to them.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { followingPage, activeToday, latestPinnedFirst, topWeekPage } from '$lib/forum/lists';
import { moveThreadTree } from '$lib/dmart/tree';
import { newKey } from '$lib/forum/badges/keys';
import { setFollow } from '$lib/forum/follows';
import { fetchReads, isUnread, seenWriter } from '$lib/forum/reads';
import { searchPosts } from '$lib/forum/search';
import { fetchCategories } from '$lib/forum/settings';
import { accessFor } from '$lib/model/access';
import { toThread } from '$lib/model/mappers';
import { threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, CustomRole, Thread } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	dropAllCustomRoles,
	freshForum,
	ittestInput,
	list,
	putCustomRole,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

// search snippets need a DOM; no part of this suite looks at them
vi.mock('$lib/markdown', () => ({ excerpt: (s: string) => s }));

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U;

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

async function load(category: string, shortname: string): Promise<Thread> {
	const rec = (await list(admin, `/c/pub/${category}`, true)).find(
		(r) => r.shortname === shortname
	);
	if (!rec) throw new Error(`thread ${shortname} not found`);
	return toThread(rec);
}

const names = (xs: { thread: Thread }[]) => xs.map((x) => x.thread.shortname);

/** The threads Latest shows in bold for `user` (new to them, by their read records). */
async function boldOnLatest(user: string, scopes: string[]): Promise<string[]> {
	const { items } = await latestPinnedFirst(scopes);
	const reads = await fetchReads(user, items.map((x) => threadKey(x.thread)).filter(Boolean));
	const ctx = { now: new Date(), joinedAt: new Date(0) };
	return names(
		items.filter((x) =>
			isUnread({ createdAt: x.thread.createdAt, ...x.stats }, reads.get(threadKey(x.thread)), ctx)
		)
	);
}
const path = (c: string, s: string) => `c/pub/${c}/${s}`;

let bare: string, answered: string, locked: string, hot: string, warm: string;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob] = await Promise.all([member('itlista'), member('itlistb')]);
	bare = await thread(bob.token, 'pub', 'general', 'no replies');
	answered = await thread(bob.token, 'pub', 'general', 'one reply');
	locked = await thread(bob.token, 'pub', 'general', 'locked and bare');
	hot = await thread(bob.token, 'pub', 'general', 'three replies');
	warm = await thread(bob.token, 'pub', 'general', 'one reply too');
	await reply(alice.token, path('general', answered));
	for (let i = 0; i < 3; i++) await reply(alice.token, path('general', hot));
	await reply(alice.token, path('general', warm));
	const lock = await req(admin, 'update', 'content', 'c/pub/general', locked, {
		payload: {
			content_type: 'json',
			schema_shortname: 'thread_discussion',
			body: { ...threadBody('locked and bare'), locked: true }
		}
	});
	expect(lock.status).toBe('success');
}, 180_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('list queries', () => {
	it('top this week: three replies today rank above one', async () => {
		useClient(alice.token);
		const top = await topWeekPage(['/c/pub']);
		const got = names(top);
		expect(got.indexOf(hot)).toBeGreaterThanOrEqual(0);
		expect(got.indexOf(hot)).toBeLessThan(got.indexOf(warm));
		expect(got).not.toContain(bare);
		expect(top.find((i) => i.thread.shortname === hot)?.stats.replies).toBe(3);
	});

	it('active today counts the category threads (posts and replies once each)', async () => {
		useClient(alice.token);
		const today = await activeToday(['/c/pub']);
		expect(today.get('general')).toBe(5);
	});

	it('following: followed and owned threads, minus a muted owned one', async () => {
		const mine = await thread(alice.token, 'pub', 'general', 'alice owns');
		const mineMuted = await thread(alice.token, 'pub', 'general', 'alice muted');
		const followed = await load('general', answered);
		useClient(alice.token);
		await setFollow(alice.shortname, followed, 'following');
		await setFollow(alice.shortname, await load('general', mineMuted), 'muted');
		const got = names(await followingPage(alice.shortname, ['/c/pub']));
		expect(got).toContain(answered);
		expect(got).toContain(mine);
		expect(got).not.toContain(mineMuted);
		expect(got).not.toContain(bare);
	});

	it('following: a followed thread that moved category stays, and its record learns the move', async () => {
		const short = await thread(bob.token, 'pub', 'movable', 'will move');
		const before = await load('movable', short);
		useClient(alice.token);
		await setFollow(alice.shortname, before, 'following');
		useClient(admin);
		await moveThreadTree(
			{ tier: 'pub', category: 'movable', thread: short },
			{ tier: 'pub', category: 'movable2' }
		);
		useClient(alice.token);
		const got = await followingPage(alice.shortname, ['/c/pub']);
		expect(got.find((i) => i.thread.shortname === short)?.thread.ref.subpath).toBe(
			'/c/pub/movable2'
		);
		const key = before.uuid.replace(/-/g, '').toLowerCase();
		await vi.waitFor(async () => {
			const rec = (await list(alice.token, `/follows/${alice.shortname}`, true)).find(
				(r) => r.shortname === key
			);
			expect(rec.attributes.payload.body.thread_subpath).toBe(`/c/pub/movable2/${short}`);
		});
	});

	it("a staff-tier thread never shows in a member's top list", async () => {
		const staffThread = await thread(admin, 'staff', 'team', 'staff only');
		const staffReplied = await thread(admin, 'staff', 'team', 'staff replied');
		await reply(admin, `c/staff/team/${staffReplied}`);
		useClient(alice.token);
		const scopes = ['/c/pub', '/c/mem'];
		const top = names(await topWeekPage(scopes));
		for (const n of [staffThread, staffReplied]) expect(top).not.toContain(n);
	});

	it('bold rows: a reply past the read record shows the thread as new until it is read', async () => {
		const short = await thread(bob.token, 'pub', 'general', 'unread flow');
		await reply(bob.token, path('general', short));
		const t = await load('general', short);
		useClient(alice.token);
		const w = seenWriter(alice.shortname);
		w.see(t, 1);
		await w.flush();
		expect(await boldOnLatest(alice.shortname, ['/c/pub'])).not.toContain(short);

		await reply(bob.token, path('general', short));
		expect(await boldOnLatest(alice.shortname, ['/c/pub'])).toContain(short);

		w.see(t, 2);
		await w.flush();
		expect(await boldOnLatest(alice.shortname, ['/c/pub'])).not.toContain(short);
	});
});

describe('custom role scopes', () => {
	const MEMBER = rolesForForumRole(SPACE, 'member');
	const VAULT: Category = {
		key: 'vault',
		name: { en: 'Vault', ar: 'الخزنة' },
		description: {},
		icon: 'message-square',
		color: '#0369a1',
		order: 40,
		parent: null,
		post_types: ['discussion'],
		tier: 'priv'
	};
	const KEY = newKey('r');
	const WORD = 'zzvaultword';
	/** The role as settings hold it once applied: Read in the private category. */
	const def: CustomRole = {
		key: KEY,
		name: { en: 'Vault readers', ar: 'قرّاء الخزنة' },
		description: {},
		powers: { vault: 'read' },
		applied: { vault: 'read' }
	};
	let holder: U, other: U;
	let bareVault: string, answeredVault: string;

	/** What the session works out for a member holding `roles`, from the stored categories. */
	const accessOf = async (roles: string[]) =>
		accessFor({
			space: SPACE,
			role: 'member',
			accountRoles: roles,
			customRoles: [def],
			categories: await fetchCategories(),
			requireLogin: false
		});

	beforeAll(async () => {
		useClient(admin);
		await runInstall({ ...ittestInput(), categories: [VAULT] }, () => {});
		const role = await putCustomRole(def);
		[holder, other] = await Promise.all([member('itlisth'), member('itlisto')]);
		await grantRoles(holder.shortname, [...MEMBER, role]);
		bareVault = await thread(admin, 'priv', 'vault', `${WORD} bare`);
		answeredVault = await thread(admin, 'priv', 'vault', `${WORD} answered`);
		await reply(admin, `c/priv/vault/${answeredVault}`);
	}, 180_000);

	afterAll(async () => {
		for (const u of [holder, other])
			if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
		await dropAllCustomRoles();
	}, 60_000);

	it("a role holder's Latest and search include a private category; another member's do not", async () => {
		const base = ['/c/pub', '/c/pubreply', '/c/pubstaff', '/c/mem', '/c/memreply', '/c/memstaff'];
		useClient(holder.token);
		const mine = (await accessOf([...MEMBER, `${SPACE}_cr_${KEY}`])).scopes;
		useClient(other.token);
		const theirs = (await accessOf(MEMBER)).scopes;
		expect(mine).toEqual([...base, '/c/priv/vault']);
		expect(theirs).toEqual(base); // no role: exactly today's queries
		const vault = [bareVault, answeredVault].sort();
		useClient(holder.token);
		const latest = names((await latestPinnedFirst(mine)).items);
		const hits = (await searchPosts(WORD, { scopes: mine })).hits.map((h) => h.thread.shortname);
		expect(latest).toEqual(expect.arrayContaining(vault));
		expect(hits.sort()).toEqual(vault);

		useClient(other.token);
		const otherLatest = names((await latestPinnedFirst(theirs)).items);
		for (const t of vault) expect(otherLatest).not.toContain(t);
		expect((await searchPosts(WORD, { scopes: theirs })).hits).toEqual([]);
	});
});
