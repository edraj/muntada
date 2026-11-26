// Jawab's counts on the dev dmart (src/lib/forum/qaCounts.ts): questions and solved questions per
// category, main replies per thread, a member's questions and answers, each in a fixed number of
// queries per scope, the same for 3 categories as for 30.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import { mainReplyCounts, qaActivity, qaCategoryCounts } from '$lib/forum/qaCounts';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, Thread, TierKey } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	bodyOnly,
	dropAllCustomRoles,
	dropSpace,
	ittestInput,
	reply,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U;

const QA = ['thread_question'];

const cat = (key: string, tier: TierKey, order: number): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order,
	parent: null,
	post_types: ['question'],
	tier
});

/** 3 new Q&A categories in pubstaff, 30 in memstaff. */
const FEW = ['qps1', 'qps2', 'qps3'];
const MANY = Array.from({ length: 30 }, (_, i) => `qms${String(i + 1).padStart(2, '0')}`);
const SAME_THREADS = 30;

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

/** A body patch as the post's owner (or staff): what posting.ts's patchBody sends. */
async function patchBody(
	token: string,
	subpath: string,
	shortname: string,
	body: Record<string, unknown>
): Promise<void> {
	const res = await req(token, 'update', 'content', subpath, shortname, bodyOnly(body));
	expect(res.status).toBe('success');
}
const softDelete = (token: string, subpath: string, shortname: string) =>
	patchBody(token, subpath, shortname, { deleted: true, body: '' });

const asThread = (subpath: string, shortname: string): Thread =>
	({ uuid: shortname, ref: { subpath, shortname }, shortname }) as unknown as Thread;

/**
 * `n` questions over `cats` in turn (as the admin); every other one gets an answer, which is
 * accepted.
 */
async function spread(tier: TierKey, cats: string[], n: number): Promise<Thread[]> {
	const made: Thread[] = [];
	for (let i = 0; i < n; i++) {
		const at = `c/${tier}/${cats[i % cats.length]}`;
		const name = await thread(admin, tier, cats[i % cats.length], `spread ${i}`, 'question');
		made.push(asThread('/' + at, name));
		if (i % 2 === 0) {
			const answer = await reply(admin, `${at}/${name}`, 'answer');
			await patchBody(admin, at, name, { accepted_reply: answer });
		}
	}
	return made;
}

let q1: string, q2: string, q3: string, q4: string, d1: string;
let manyThreads: Thread[];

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
	[alice, bob] = await Promise.all([member('itqaa'), member('itqab')]);

	// q1 (alice): bob's answer accepted; under it alice's comment (a side reply); alice's own
	// answer; alice's answer taken back (deleted).
	q1 = await thread(alice.token, 'pub', 'qa', 'Q one', 'question');
	const a1 = await reply(bob.token, `c/pub/qa/${q1}`, 'the answer');
	await reply(alice.token, `c/pub/qa/${q1}`, 'thanks', a1);
	await reply(alice.token, `c/pub/qa/${q1}`, 'my own answer');
	const gone = await reply(alice.token, `c/pub/qa/${q1}`, 'taken back');
	await softDelete(alice.token, `c/pub/qa/${q1}`, gone);
	await patchBody(alice.token, 'c/pub/qa', q1, { accepted_reply: a1 });

	// q2 (alice): accepted, then unaccepted (a null in the patch removes the key)
	q2 = await thread(alice.token, 'pub', 'qa', 'Q two', 'question');
	const a2 = await reply(bob.token, `c/pub/qa/${q2}`, 'maybe');
	await patchBody(alice.token, 'c/pub/qa', q2, { accepted_reply: a2 });
	await patchBody(alice.token, 'c/pub/qa', q2, { accepted_reply: null });

	// q3 (alice): answered and accepted, then deleted
	q3 = await thread(alice.token, 'pub', 'qa', 'Q three', 'question');
	const a3 = await reply(bob.token, `c/pub/qa/${q3}`, 'gone with it');
	await patchBody(alice.token, 'c/pub/qa', q3, { accepted_reply: a3 });
	await softDelete(alice.token, 'c/pub/qa', q3);

	// q4 (bob), answered by alice
	q4 = await thread(bob.token, 'pub', 'qa', 'Q four', 'question');
	await reply(alice.token, `c/pub/qa/${q4}`, 'try this');

	// alice's discussion (not a question), with her own reply on it
	d1 = await thread(alice.token, 'pub', 'general', 'D one');
	await reply(alice.token, `c/pub/general/${d1}`, 'and another thing');

	// the same questions over 3 categories and over 30
	await spread('pubstaff', FEW, SAME_THREADS);
	manyThreads = await spread('memstaff', MANY, SAME_THREADS);
}, 300_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

/** `run()`'s answer and the queries it sent. */
async function counted<T>(run: () => Promise<T>): Promise<{ value: T; queries: number }> {
	vi.mocked(query).mockClear();
	const value = await run();
	return { value, queries: vi.mocked(query).mock.calls.length };
}

describe('qaCategoryCounts on the dev dmart', () => {
	it('counts the live questions per category, and those with an accepted answer', async () => {
		useClient(alice.token);
		const m = await qaCategoryCounts(['/c/pub'], QA);
		// q1, q2 and q4; q3 is deleted. Only q1 keeps an accepted answer.
		expect(m.get('qa')).toEqual({ questions: 3, solved: 1 });
		// a category of discussions has no questions, so no entry
		expect(m.has('general')).toBe(false);
	});

	it('takes the same number of queries for 3 categories as for 30, with the same questions', async () => {
		useClient(alice.token);
		const few = await counted(() => qaCategoryCounts(['/c/pubstaff'], QA));
		const many = await counted(() => qaCategoryCounts(['/c/memstaff'], QA));
		expect(FEW.map((k) => few.value.get(k))).toEqual(FEW.map(() => ({ questions: 10, solved: 5 })));
		expect(MANY.map((k) => many.value.get(k))).toEqual(
			MANY.map((_, i) => ({ questions: 1, solved: i % 2 === 0 ? 1 : 0 }))
		);
		expect(few.queries).toBe(2);
		expect(many.queries).toBe(2);
		const both = await counted(() => qaCategoryCounts(['/c/pubstaff', '/c/memstaff'], QA));
		expect(both.queries).toBe(4);
		expect(both.value.size).toBe(FEW.length + MANY.length);
	});
});

describe('mainReplyCounts on the dev dmart', () => {
	it('counts main replies only: side replies and deleted ones are left out', async () => {
		useClient(alice.token);
		const m = await mainReplyCounts(
			[
				asThread('/c/pub/qa', q1),
				asThread('/c/pub/qa', q2),
				asThread('/c/pub/qa', q4),
				asThread('/c/pub/general', d1)
			],
			['/c/pub']
		);
		expect(m).toEqual(
			new Map([
				[`/c/pub/qa/${q1}`, 2], // bob's answer and alice's own
				[`/c/pub/qa/${q2}`, 1],
				[`/c/pub/qa/${q4}`, 1],
				[`/c/pub/general/${d1}`, 1]
			])
		);
	});

	it('takes one query per scope for 3 threads and for 30', async () => {
		useClient(alice.token);
		const few = await counted(() => mainReplyCounts(manyThreads.slice(0, 3), ['/c/memstaff']));
		const many = await counted(() => mainReplyCounts(manyThreads, ['/c/memstaff']));
		expect([...few.value.values()]).toEqual([1, 0, 1]);
		expect([...many.value.values()].reduce((a, n) => a + n, 0)).toBe(SAME_THREADS / 2);
		expect(few.queries).toBe(1);
		expect(many.queries).toBe(1);
	});
});

describe('qaActivity on the dev dmart', () => {
	it("counts a member's live questions and live main replies", async () => {
		useClient(alice.token);
		// questions: q1, q2 (q3 is deleted; the discussion is no question)
		// answers: her own on q1, on q4 and on her discussion (not the comment, not the deleted one)
		expect(await qaActivity(alice.shortname, ['/c/pub'], QA)).toEqual({
			questions: 2,
			answers: 3
		});
		// q4; the answers on q1, q2 and q3
		expect(await qaActivity(bob.shortname, ['/c/pub'], QA)).toEqual({
			questions: 1,
			answers: 3
		});
	});

	it('takes one query per scope', async () => {
		useClient(alice.token);
		const one = await counted(() => qaActivity(alice.shortname, ['/c/pub'], QA));
		const three = await counted(() =>
			qaActivity(alice.shortname, ['/c/pub', '/c/pubstaff', '/c/memstaff'], QA)
		);
		expect(one.queries).toBe(1);
		expect(three.queries).toBe(3);
		expect(three.value).toEqual(one.value);
	});
});
