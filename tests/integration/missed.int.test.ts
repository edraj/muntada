// What you missed (round 3), against the live dmart: the follow search (one per scope, a
// `( … or … )` group of followed categories and tags) finds the threads started since the last
// visit in what the member follows, and its total is exact; the new-threads search finds the rest;
// both leave out the member's own threads, deleted ones, ignored members' threads, muted
// categories, threads from before the window and tiers the member can't read (dmart answers that
// scope with nothing); the reaction aggregation counts a thread's own reactions and its replies';
// and the ranking puts the busiest first, Popular without what the first section shows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { followTopic, listTopicFollows } from '$lib/forum/followTopics';
import {
	followedCount,
	followedSince,
	missedDigest,
	reactionCounts,
	type MissedInput
} from '$lib/forum/missed';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Thread } from '$lib/model/types';
import {
	SPACE,
	content,
	freshForum,
	ittestInput,
	mk,
	reaction,
	reply,
	req,
	threadBody,
	useClient
} from './forum';
import { grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let ann: U, bob: U, troll: U, staff: U;
const CATS = new Map(ittestInput().categories.map((c) => [c.key, c]));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function user(prefix: string, role: 'member' | 'moderator' = 'member'): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

/** A thread as `u`; resolves with its path ('c/<tier>/<cat>/<shortname>'). */
async function started(
	u: U,
	tier: string,
	cat: string,
	title: string,
	o: { tags?: string[]; deleted?: boolean } = {}
): Promise<string> {
	const res = await mk(
		u.token,
		'content',
		`c/${tier}/${cat}`,
		'auto',
		content('thread_discussion', {
			...threadBody(title),
			tags: o.tags ?? [],
			deleted: o.deleted ?? false
		})
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
	return `c/${tier}/${cat}/${res.records[0].shortname}`;
}

const titles = (ts: { thread: Thread }[] | Thread[] | null) =>
	(ts ?? []).map((x) => ('thread' in x ? x.thread : x).body.title);

let from: Date;
const RUN = Date.now().toString(36);
const T = (s: string) => `${s} ${RUN}`;
let input: MissedInput;

beforeAll(async () => {
	await freshForum();
	[ann, bob, troll] = await Promise.all([user('itmsa'), user('itmsb'), user('itmst')]);
	staff = await user('itmss', 'moderator');

	useClient(bob.token);
	await followTopic(bob.shortname, 'category', 'general');
	await followTopic(bob.shortname, 'tag', 'trips');
	await followTopic(bob.shortname, 'category', 'team'); // a tier bob can't read

	// before the window
	await started(ann, 'pub', 'general', T('Old general'));
	await sleep(50);
	from = new Date();
	await sleep(50);

	const g1 = await started(ann, 'pub', 'general', T('Followed by category'));
	await reply(troll.token, g1, 'one');
	await reply(staff.token, g1, 'two');
	const m1 = await started(ann, 'pub', 'movable', T('Followed by tag'), { tags: ['trips'] });
	const m1r = await reply(staff.token, m1, 'nice');
	expect((await reaction(bob.token, bob.shortname, m1)).status).toBe('success');
	expect((await reaction(troll.token, troll.shortname, m1)).status).toBe('success');
	expect((await reaction(staff.token, staff.shortname, `${m1}/${m1r}`)).status).toBe('success');
	const p1 = await started(ann, 'pub', 'movable2', T('Popular elsewhere'));
	await reply(staff.token, p1, 'busy');
	expect((await reaction(staff.token, staff.shortname, p1)).status).toBe('success');
	expect((await reaction(troll.token, troll.shortname, p1)).status).toBe('success');
	await started(ann, 'mem', 'lounge', T('Quiet lounge'));
	// left out: bob's own, troll's (ignored), deleted, muted category, unreadable tier
	await started(bob, 'pub', 'general', T('Bob own'));
	await started(troll, 'pub', 'general', T('Troll thread'), { tags: ['trips'] });
	await started(ann, 'pub', 'general', T('Deleted one'), { deleted: true });
	await started(ann, 'pub', 'movable3', T('Muted category'), { tags: ['trips'] });
	await started(staff, 'staff', 'team', T('Staff only'), { tags: ['trips'] });

	input = {
		me: bob.shortname,
		scopes: ['/c/pub', '/c/mem', '/c/staff'],
		from,
		topics: await listTopicFollows(bob.shortname),
		categoryOf: (k) => CATS.get(k),
		mutes: { members: [troll.shortname], categories: [{ tier: 'pub', key: 'movable3' }] }
	};
}, 240_000);

afterAll(() => useClient(null));

describe('what you missed', () => {
	it('finds the new threads in what the member follows, with an exact total', async () => {
		useClient(bob.token);
		const got = await followedSince(input);
		expect(titles(got.threads).sort()).toEqual([T('Followed by category'), T('Followed by tag')]);
		expect(got.total).toBe(2);
		// the banner's count: the same searches as counters
		expect(await followedCount(input)).toBe(2);
	});

	it('counts a thread’s own reactions and its replies’', async () => {
		useClient(bob.token);
		const { threads } = await followedSince(input);
		const counts = await reactionCounts(input.scopes, threads);
		const byTitle = new Map(threads.map((t) => [t.body.title, t]));
		const tagged = byTitle.get(T('Followed by tag'))!;
		expect(counts.get(`${tagged.ref.subpath}/${tagged.shortname}`)).toBe(3);
		const plain = byTitle.get(T('Followed by category'))!;
		expect(counts.get(`${plain.ref.subpath}/${plain.shortname}`)).toBeUndefined();
	});

	it('ranks both sections by replies + reactions; Popular leaves out the followed ones', async () => {
		useClient(bob.token);
		const d = await missedDigest(input);
		// tag: 1 reply + 3 reactions; category: 2 replies
		expect(titles(d.followed)).toEqual([T('Followed by tag'), T('Followed by category')]);
		// elsewhere: 1 reply + 2 reactions; the lounge: nothing yet
		expect(titles(d.popular)).toEqual([T('Popular elsewhere'), T('Quiet lounge')]);
	});

	it('has no first section on a forum without category and tag follows', async () => {
		useClient(bob.token);
		const d = await missedDigest({ ...input, topics: null });
		expect(d.followed).toBeNull();
		expect(titles(d.popular)).toEqual([
			T('Followed by tag'),
			T('Popular elsewhere'),
			T('Followed by category'),
			T('Quiet lounge')
		]);
	});

	it('finds them with only categories followed, or only tags', async () => {
		useClient(bob.token);
		const cats = { ...input, topics: input.topics!.filter((f) => f.kind === 'category') };
		const byCat = await followedSince(cats);
		expect(titles(byCat.threads)).toEqual([T('Followed by category')]);
		expect(byCat.total).toBe(1);
		expect(await followedCount(cats)).toBe(1);
		const tags = { ...input, topics: input.topics!.filter((f) => f.kind === 'tag') };
		const byTag = await followedSince(tags);
		expect(titles(byTag.threads)).toEqual([T('Followed by tag')]);
		expect(await followedCount(tags)).toBe(1);
	});

	it('leaves out the reader’s own threads, whoever reads', async () => {
		useClient(ann.token);
		const got = await followedSince({ ...input, me: ann.shortname });
		expect(titles(got.threads)).toEqual([T('Bob own')]);
		expect(got.total).toBe(1);
		expect(await followedCount({ ...input, me: ann.shortname })).toBe(1);
	});

	it('leaves a thread out once it is deleted', async () => {
		useClient(bob.token);
		const { threads } = await followedSince(input);
		const tagged = threads.find((t) => t.body.title === T('Followed by tag'))!;
		const res = await req(
			ann.token,
			'patch',
			'content',
			tagged.ref.subpath.slice(1),
			tagged.shortname,
			{ payload: { content_type: 'json', body: { deleted: true, body: '', revisions: null } } }
		);
		expect(res.status, JSON.stringify(res.error)).toBe('success');
		const after = await followedSince(input);
		expect(titles(after.threads)).toEqual([T('Followed by category')]);
		expect(after.total).toBe(1);
		expect(await followedCount(input)).toBe(1);
	});
});
