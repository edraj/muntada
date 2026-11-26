// Halqa's conversation rows on a real dmart (src/lib/forum/rowActivity.ts): each listed thread's
// newest reply (who wrote it and what, a deleted one marked), and how many live replies each had
// since a time, in one query per scope however many threads the page lists.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import { lastReplies, repliesSince } from '$lib/forum/rowActivity';
import { statsByScope } from '$lib/forum/threads';
import { toThread } from '$lib/model/mappers';
import { repliesSubpath } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Thread } from '$lib/model/types';
import { SPACE, freshForum, list, reply, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U;
const SCOPES = ['/c/pub'];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

const path = (cat: string, name: string) => `c/pub/${cat}/${name}`;
const load = async (cat: string): Promise<Thread[]> =>
	(await list(admin, `/c/pub/${cat}`, true)).map(toThread);
const of = <T>(m: Map<string, T>, t: Thread) => m.get(repliesSubpath(t.ref));

/** The rows' items as a list page has them (their stats), then lastReplies and its query count. */
async function newest(threads: Thread[]) {
	const stats = await statsByScope(SCOPES, threads);
	const items = threads.map((t) => ({ thread: t, stats: stats.get(repliesSubpath(t.ref))! }));
	vi.mocked(query).mockClear();
	const out = await lastReplies(SCOPES, items);
	return { out, queries: vi.mocked(query).mock.calls.length };
}

async function today(threads: Thread[], from: Date) {
	vi.mocked(query).mockClear();
	const out = await repliesSince(threads, SCOPES, from);
	return { out, queries: vi.mocked(query).mock.calls.length };
}

let tA: string, tB: string, tC: string, tD: string;
let before: Date;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob] = await Promise.all([member('ithra'), member('ithrb')]);
	before = new Date(Date.now() - 60_000);
	tA = await thread(admin, 'pub', 'general', 'A: bob last');
	await reply(alice.token, path('general', tA), 'Alice first.');
	await reply(bob.token, path('general', tA), '> Alice first.\n\nBob last.');
	tB = await thread(admin, 'pub', 'general', 'B: alice last');
	await reply(bob.token, path('general', tB), 'Bob first.');
	await reply(alice.token, path('general', tB), 'Alice last.');
	// no replies: no entry (the row shows the opening post)
	tC = await thread(bob.token, 'pub', 'general', 'C: bare');
	// the newest reply was taken back: it still names its author, marked deleted, without its text
	tD = await thread(admin, 'pub', 'general', 'D: deleted last');
	await reply(alice.token, path('general', tD), 'Alice stays.');
	const gone = await reply(bob.token, path('general', tD), 'Bob takes it back.');
	const rec = (await list(admin, path('general', tD), true)).find((r) => r.shortname === gone);
	const p = rec.attributes.payload;
	const res = await req(admin, 'update', 'content', path('general', tD), gone, {
		payload: {
			content_type: 'json',
			schema_shortname: p.schema_shortname,
			body: { ...p.body, deleted: true, body: '' }
		}
	});
	expect(res.status).toBe('success');
	// a second category, for a longer page
	for (let i = 0; i < 10; i++) {
		const t = await thread(admin, 'pub', 'movable', `M${i}`);
		if (i % 2 === 0)
			await reply(i % 4 === 0 ? alice.token : bob.token, path('movable', t), `M${i}`);
	}
}, 300_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('lastReplies on a real dmart', () => {
	it("gives each thread's newest reply: its author and text, a deleted one marked", async () => {
		useClient(alice.token);
		const threads = await load('general');
		const { out } = await newest(threads);
		const get = (name: string) =>
			of(
				out,
				threads.find((t) => t.shortname === name)!
			);
		expect(get(tA)).toEqual({
			owner: bob.shortname,
			body: '> Alice first.\n\nBob last.',
			deleted: false
		});
		expect(get(tB)).toEqual({ owner: alice.shortname, body: 'Alice last.', deleted: false });
		expect(get(tC)).toBeUndefined();
		expect(get(tD)).toEqual({ owner: bob.shortname, body: '', deleted: true });
	});

	it('takes one query per scope, whatever the length of the page', async () => {
		useClient(alice.token);
		const short = await newest((await load('general')).filter((t) => t.shortname === tA));
		const all = [...(await load('general')), ...(await load('movable'))];
		const long = await newest(all);
		expect(all.length).toBeGreaterThanOrEqual(14);
		expect(short.queries).toBe(1);
		expect(long.queries).toBe(1);
		const replied = all.filter((t) => t.shortname !== tC && !/^M[13579]$/.test(t.body.title));
		for (const t of replied) expect(of(long.out, t), t.body.title).toBeTruthy();
	});
});

describe('repliesSince on a real dmart', () => {
	it("counts each thread's live replies since the time, in one query per scope", async () => {
		useClient(alice.token);
		const all = [...(await load('general')), ...(await load('movable'))];
		const { out, queries } = await today(all, before);
		expect(queries).toBe(1);
		const get = (name: string) =>
			of(
				out,
				all.find((t) => t.shortname === name)!
			);
		expect(get(tA)).toBe(2);
		expect(get(tB)).toBe(2);
		expect(get(tC)).toBeUndefined();
		// the deleted reply doesn't count
		expect(get(tD)).toBe(1);
		// nothing since a time after them all
		const later = await today(all, new Date(Date.now() + 60_000));
		expect(later.out.size).toBe(0);
		expect(later.queries).toBe(1);
	});
});
