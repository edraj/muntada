/* eslint-disable @typescript-eslint/no-explicit-any */
// Classic's board numbers on the dev dmart (src/lib/forum/classicIndex.ts): per category, the
// live threads, their live replies and the last post, read in a fixed number of queries per
// scope, the same for 3 categories as for 30.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query, type Q } from '$lib/dmart/client';
import { forumNumbers } from '$lib/forum/classicIndex';
import { parseDmartDate } from '$lib/model/mappers';
import { threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, TierKey } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	dropAllCustomRoles,
	dropSpace,
	ittestInput,
	list,
	reply,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U;

const cat = (key: string, tier: TierKey, order: number): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order,
	parent: null,
	post_types: ['discussion'],
	tier
});

/** 3 new categories in pubstaff, 30 in memstaff (the installed ones there stay empty). */
const FEW = ['ps1', 'ps2', 'ps3'];
const MANY = Array.from({ length: 30 }, (_, i) => `ms${String(i + 1).padStart(2, '0')}`);
const SAME_THREADS = 30;

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

/** The record of `shortname` at `subpath`, as the admin reads it. */
async function rec(subpath: string, shortname: string): Promise<any> {
	const r = (await list(admin, subpath, true)).find((x) => x.shortname === shortname);
	if (!r) throw new Error(`${subpath}/${shortname} not found`);
	return r;
}
const createdAt = async (subpath: string, shortname: string) =>
	parseDmartDate(String((await rec(subpath, shortname)).attributes.created_at));
/** The thread's read-record key. */
const keyOf = async (subpath: string, shortname: string) =>
	threadKey({ uuid: String((await rec(subpath, shortname)).uuid) });

async function softDelete(token: string, subpath: string, shortname: string): Promise<void> {
	const r = await rec(subpath, shortname);
	const p = r.attributes.payload;
	const res = await req(token, 'update', 'content', subpath, shortname, {
		payload: {
			content_type: 'json',
			schema_shortname: p.schema_shortname,
			body: { ...p.body, deleted: true, body: '' }
		}
	});
	expect(res.status).toBe('success');
}

/** `n` threads over `cats` in turn (as the admin); every other one gets a reply. */
async function spread(tier: TierKey, cats: string[], n: number): Promise<void> {
	const made: string[] = [];
	for (let i = 0; i < n; i++)
		made.push(await thread(admin, tier, cats[i % cats.length], `spread ${i}`));
	for (let i = 0; i < n; i += 2)
		await reply(admin, `c/${tier}/${cats[i % cats.length]}/${made[i]}`);
}

let g1: string, gReplyBob: string;
let m2: string;
let k1: string;
let newer: string;

beforeAll(async () => {
	admin = await adminToken();
	await dropAllCustomRoles();
	await dropSpace();
	useClient(admin);
	const input = ittestInput();
	await runInstall(
		{
			...input,
			categories: [
				...input.categories,
				...FEW.map((k, i) => cat(k, 'pubstaff', 20 + i)),
				...MANY.map((k, i) => cat(k, 'memstaff', 30 + i))
			]
		},
		() => {}
	);
	[alice, bob] = await Promise.all([member('itclia'), member('itclib')]);

	// general: the newest live reply is bob's on g1; a newer reply on g2 was deleted, and so was
	// one of g1's (it still counts in g1's own reply count, as the thread page numbers it).
	g1 = await thread(bob.token, 'pub', 'general', 'General one');
	const g2 = await thread(alice.token, 'pub', 'general', 'General two');
	await reply(alice.token, `c/pub/general/${g1}`, 'first');
	const gone = await reply(alice.token, `c/pub/general/${g1}`, 'taken back');
	await softDelete(alice.token, `c/pub/general/${g1}`, gone);
	gReplyBob = await reply(bob.token, `c/pub/general/${g1}`, 'last word');
	const late = await reply(alice.token, `c/pub/general/${g2}`, 'late, then deleted');
	await softDelete(alice.token, `c/pub/general/${g2}`, late);

	// movable: threads and no replies
	await thread(alice.token, 'pub', 'movable', 'Movable one');
	m2 = await thread(bob.token, 'pub', 'movable', 'Movable two');

	// movable2: a deleted thread's replies don't count, newer though they are
	k1 = await thread(alice.token, 'pub', 'movable2', 'Kept');
	const doomed = await thread(bob.token, 'pub', 'movable2', 'Doomed');
	await reply(alice.token, `c/pub/movable2/${doomed}`, 'on doomed');
	await reply(bob.token, `c/pub/movable2/${doomed}`, 'on doomed too');
	await softDelete(admin, 'c/pub/movable2', doomed);

	// movable3: a thread newer than the category's newest reply is its last post
	const older = await thread(bob.token, 'pub', 'movable3', 'Older');
	await reply(alice.token, `c/pub/movable3/${older}`, 'answer');
	newer = await thread(alice.token, 'pub', 'movable3', 'Newer');

	// the same threads over 3 categories and over 30
	await spread('pubstaff', FEW, SAME_THREADS);
	await spread('memstaff', MANY, SAME_THREADS);
}, 300_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

/** forumNumbers(scopes) and the queries it sent. */
async function counted(scopes: string[]) {
	vi.mocked(query).mockClear();
	const numbers = await forumNumbers(scopes);
	const sent = vi.mocked(query).mock.calls.map(([q]) => q);
	return { numbers, queries: sent.length, sent };
}

/** The reply-group aggregations among `sent`. */
const replyGroupQueries = (sent: Q[]) =>
	sent.filter(
		(q) =>
			q.type === 'aggregation' &&
			q.filter_schema_names?.includes('reply') &&
			!q.search?.includes('@subpath:')
	);

describe('forumNumbers on the dev dmart', () => {
	it('counts live threads and live replies, and finds the last reply with its thread', async () => {
		useClient(alice.token);
		const numbers = await forumNumbers(['/c/pub']);
		const general = numbers.get('general');
		expect(general).toMatchObject({ threads: 2, replies: 2 });
		expect(general?.last).toEqual({
			thread: { subpath: '/c/pub/general', shortname: g1 },
			threadKey: await keyOf('c/pub/general', g1),
			title: 'General one',
			author: bob.shortname,
			at: await createdAt(`c/pub/general/${g1}`, gReplyBob),
			// the thread page counts the deleted reply too
			threadReplies: 3
		});
	});

	it('a category with threads and no replies: its newest thread, by its starter', async () => {
		useClient(alice.token);
		const numbers = await forumNumbers(['/c/pub']);
		expect(numbers.get('movable')).toEqual({
			threads: 2,
			replies: 0,
			last: {
				thread: { subpath: '/c/pub/movable', shortname: m2 },
				threadKey: await keyOf('c/pub/movable', m2),
				title: 'Movable two',
				author: bob.shortname,
				at: await createdAt('c/pub/movable', m2),
				threadReplies: 0
			}
		});
	});

	it("a deleted thread and its replies don't count", async () => {
		useClient(alice.token);
		const numbers = await forumNumbers(['/c/pub']);
		expect(numbers.get('movable2')).toEqual({
			threads: 1,
			replies: 0,
			last: {
				thread: { subpath: '/c/pub/movable2', shortname: k1 },
				threadKey: await keyOf('c/pub/movable2', k1),
				title: 'Kept',
				author: alice.shortname,
				at: await createdAt('c/pub/movable2', k1),
				threadReplies: 0
			}
		});
	});

	it('a thread newer than every reply of its category is the last post', async () => {
		useClient(alice.token);
		const numbers = await forumNumbers(['/c/pub']);
		expect(numbers.get('movable3')).toMatchObject({
			threads: 2,
			replies: 1,
			last: {
				thread: { subpath: '/c/pub/movable3', shortname: newer },
				title: 'Newer',
				author: alice.shortname,
				threadReplies: 0
			}
		});
		// an empty category has no entry (rollUp reads it as zeros)
		expect(numbers.has('qa')).toBe(false);
	});

	it('takes the same number of queries for 3 categories as for 30, with the same threads', async () => {
		useClient(alice.token);
		const few = await counted(['/c/pubstaff']);
		const many = await counted(['/c/memstaff']);
		expect(FEW.map((k) => few.numbers.get(k)?.threads)).toEqual([10, 10, 10]);
		expect(MANY.map((k) => many.numbers.get(k)?.threads)).toEqual(MANY.map(() => 1));
		const sum = (m: Map<string, { threads: number; replies: number }>) =>
			[...m.values()].reduce((a, n) => a + n.replies, 0);
		expect(sum(few.numbers)).toBe(SAME_THREADS / 2);
		expect(sum(many.numbers)).toBe(SAME_THREADS / 2);
		expect(few.queries).toBe(many.queries);
		// per scope, whatever the categories and the replied threads: threads, deleted threads,
		// replies; then the last threads, the last replies and those threads' reply counts
		expect(few.queries).toBe(6);
		// the replies are read in one aggregation, never paged
		for (const { sent } of [few, many]) {
			const replies = replyGroupQueries(sent);
			expect(replies).toHaveLength(1);
			expect(replies[0]).toMatchObject({ limit: 10_000 });
			expect(replies[0].offset).toBeUndefined();
		}
	});

	it('sends the same queries per scope however many scopes', async () => {
		useClient(alice.token);
		const both = await counted(['/c/pubstaff', '/c/memstaff']);
		expect(both.queries).toBe(12);
		expect(replyGroupQueries(both.sent)).toHaveLength(2);
		expect(both.numbers.get('ps1')?.threads).toBe(10);
		expect(both.numbers.get('ms30')?.threads).toBe(1);
	});
});
