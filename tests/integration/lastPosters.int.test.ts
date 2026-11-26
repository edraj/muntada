// Classic's "Last post" column on the dev dmart (src/lib/forum/lastPosters.ts): the author of
// each listed thread's newest reply (dmart's own `posters` list has no set order), the starter
// when it has no replies, in one query per scope however many threads the page lists.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import { knownPosters, lastPosters, loadPosters } from '$lib/forum/lastPosters';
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

async function load(cat: string): Promise<Thread[]> {
	return (await list(admin, `/c/pub/${cat}`, true)).map(toThread);
}

/** lastPosters over `threads` as a list page would: their stats first, then the query count. */
async function posted(threads: Thread[]) {
	const stats = await statsByScope(SCOPES, threads);
	const items = threads.map((t) => ({ thread: t, stats: stats.get(repliesSubpath(t.ref))! }));
	vi.mocked(query).mockClear();
	const out = await lastPosters(SCOPES, items);
	return { out, queries: vi.mocked(query).mock.calls.length };
}
const by = (m: Map<string, string>, t: Thread) => m.get(repliesSubpath(t.ref));

let tA: string, tB: string, tC: string, tD: string;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob] = await Promise.all([member('itlpa'), member('itlpb')]);
	// bob answers last
	tA = await thread(admin, 'pub', 'general', 'A: bob last');
	await reply(alice.token, path('general', tA));
	await reply(bob.token, path('general', tA));
	// alice answers last (bob first: not the order of the names)
	tB = await thread(admin, 'pub', 'general', 'B: alice last');
	await reply(bob.token, path('general', tB));
	await reply(alice.token, path('general', tB));
	// no replies: its starter
	tC = await thread(bob.token, 'pub', 'general', 'C: bare');
	// the newest reply was taken back: it still stands for the thread's activity
	tD = await thread(admin, 'pub', 'general', 'D: deleted last');
	await reply(alice.token, path('general', tD));
	const gone = await reply(bob.token, path('general', tD));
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
		if (i % 2 === 0) await reply(i % 4 === 0 ? alice.token : bob.token, path('movable', t));
	}
}, 300_000);

afterAll(async () => {
	for (const u of [alice, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('lastPosters on the dev dmart', () => {
	it("names each thread's newest reply author, or its starter when it has none", async () => {
		useClient(alice.token);
		const threads = await load('general');
		const { out } = await posted(threads);
		const get = (name: string) =>
			by(
				out,
				threads.find((t) => t.shortname === name)!
			);
		expect(get(tA)).toBe(bob.shortname);
		expect(get(tB)).toBe(alice.shortname);
		expect(get(tC)).toBe(bob.shortname);
		expect(get(tD)).toBe(bob.shortname);
	});

	it('takes one query per scope, whatever the length of the page', async () => {
		useClient(alice.token);
		const short = await posted((await load('general')).filter((t) => t.shortname === tA));
		const all = [...(await load('general')), ...(await load('movable'))];
		const long = await posted(all);
		expect(all.length).toBeGreaterThanOrEqual(14);
		expect(short.queries).toBe(1);
		expect(long.queries).toBe(1);
		// every thread of the long page is named, and a bare one by its starter
		for (const t of all) expect(by(long.out, t)).toBeTruthy();
		const bare = all.filter((t) => t.shortname === tC);
		expect(by(long.out, bare[0])).toBe(bob.shortname);
	});

	it('sends no query for a page of threads with no replies', async () => {
		useClient(alice.token);
		const bareOnly = (await load('general')).filter((t) => t.shortname === tC);
		const { out, queries } = await posted(bareOnly);
		expect(queries).toBe(0);
		expect(by(out, bareOnly[0])).toBe(bob.shortname);
	});

	it('keeps the answers it has: a longer page asks only for the threads it does not know', async () => {
		useClient(alice.token);
		const general = await load('general');
		const stats = await statsByScope(SCOPES, general);
		const items = general.map((t) => ({ thread: t, stats: stats.get(repliesSubpath(t.ref))! }));
		const withReplies = items.filter((i) => i.stats.replies > 0);
		await loadPosters(SCOPES, withReplies.slice(0, 1));
		vi.mocked(query).mockClear();
		const all = await loadPosters(SCOPES, items);
		expect(vi.mocked(query).mock.calls.length).toBe(1);
		const asked = String(vi.mocked(query).mock.calls[0][0].search);
		expect(asked).not.toContain(repliesSubpath(withReplies[0].thread.ref) + '|');
		// everything is known now, and a repeat asks nothing
		vi.mocked(query).mockClear();
		await loadPosters(SCOPES, items);
		expect(vi.mocked(query).mock.calls.length).toBe(0);
		expect(knownPosters(items)).toEqual(all);
		expect(all.size).toBe(items.length);
	});
});
