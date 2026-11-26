// Search filters on the dev dmart (src/lib/forum/searchFilters.ts through searchPosts): tag,
// author, date and solved/unsolved narrow the real search, with and without text.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// no DOM here: the snippet is the text as is
vi.mock('$lib/markdown', () => ({ excerpt: (s: string) => s }));

import { searchPosts } from '$lib/forum/search';
import type { SearchFilters } from '$lib/forum/searchFilters';
import { rolesForForumRole } from '$lib/model/permissions';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	bodyOnly,
	content,
	dropAllCustomRoles,
	dropSpace,
	ittestInput,
	mk,
	reply,
	req,
	threadBody,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U;

const SCOPES = ['/c/pub'];
const QA = ['thread_question'];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

/** A thread with tags, as `token`; returns its shortname. */
async function tagged(
	token: string,
	category: string,
	postType: string,
	title: string,
	tags: string[]
): Promise<string> {
	const res = await mk(
		token,
		'content',
		`c/pub/${category}`,
		'auto',
		content(`thread_${postType}`, { ...threadBody(title), tags })
	);
	if (res.status !== 'success') throw new Error(`thread create failed: ${JSON.stringify(res)}`);
	return res.records[0].shortname;
}

let t1: string, t2: string, t3: string, qSolved: string, qOpen: string;
let r1: string, r3: string, rAnswer: string;

beforeAll(async () => {
	admin = await adminToken();
	await dropAllCustomRoles();
	await dropSpace();
	useClient(admin);
	await runInstall(ittestInput(), () => {});
	[alice, bob] = await Promise.all([member('itsfa'), member('itsfb')]);

	t1 = await tagged(alice.token, 'general', 'discussion', 'Web one', ['web-dev']);
	t2 = await tagged(bob.token, 'general', 'discussion', 'Arabic one', ['برمجة']);
	t3 = await tagged(alice.token, 'general', 'discussion', 'No tags', []);
	qSolved = await tagged(alice.token, 'qa', 'question', 'Solved q', []);
	qOpen = await tagged(bob.token, 'qa', 'question', 'Open q', []);

	r1 = await reply(alice.token, `c/pub/general/${t1}`, 'alice replies');
	r3 = await reply(bob.token, `c/pub/general/${t3}`, 'bob replies');
	rAnswer = await reply(bob.token, `c/pub/qa/${qSolved}`, 'the answer');
	const res = await req(
		alice.token,
		'update',
		'content',
		'c/pub/qa',
		qSolved,
		bodyOnly({ accepted_reply: rAnswer })
	);
	expect(res.status).toBe('success');
}, 300_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

/** The hits' names: a thread's shortname, a reply's `<thread>/<reply>`. */
async function find(filters: SearchFilters, o: { now?: Date; text?: string } = {}) {
	useClient(alice.token);
	const { hits } = await searchPosts(o.text ?? '', {
		scopes: SCOPES,
		filters,
		qaSchemas: QA,
		now: o.now,
		limit: 50
	});
	return hits.map((h) =>
		h.reply === null ? h.thread.shortname : `${h.thread.shortname}/${h.reply}`
	);
}

describe('searchPosts filters on the dev dmart', () => {
	it('a tag finds its thread and no reply', async () => {
		expect(await find({ tag: 'web-dev' })).toEqual([t1]);
		expect(await find({ tag: 'برمجة' })).toEqual([t2]);
		expect(await find({ tag: 'nothing' })).toEqual([]);
	});

	it('an author finds their threads and their replies', async () => {
		expect((await find({ author: alice.shortname })).sort()).toEqual(
			[t1, t3, qSolved, `${t1}/${r1}`].sort()
		);
		expect((await find({ author: bob.shortname })).sort()).toEqual(
			[t2, qOpen, `${t3}/${r3}`, `${qSolved}/${rAnswer}`].sort()
		);
	});

	it('a date filter counts back from now', async () => {
		const all = [t1, t2, t3, qSolved, qOpen, `${t1}/${r1}`, `${t3}/${r3}`, `${qSolved}/${rAnswer}`];
		expect((await find({ date: 'd' })).sort()).toEqual(all.sort());
		const later = new Date(Date.now() + 365 * 86_400_000);
		expect(await find({ date: 'd' }, { now: later })).toEqual([]);
	});

	it('solved finds the solved question only', async () => {
		expect(await find({ status: 'solved' })).toEqual([qSolved]);
	});

	it('unsolved finds the open question only: no replies, no discussions', async () => {
		expect(await find({ status: 'unsolved' })).toEqual([qOpen]);
	});

	it('filters combine with each other and with text', async () => {
		expect(await find({ author: alice.shortname, tag: 'web-dev' })).toEqual([t1]);
		expect(await find({ author: bob.shortname, tag: 'web-dev' })).toEqual([]);
		expect(await find({ tag: 'web-dev' }, { text: 'Web' })).toEqual([t1]);
		expect(await find({ tag: 'web-dev' }, { text: 'Arabic' })).toEqual([]);
	});
});
