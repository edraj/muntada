// The activity calendar's counts against the live dmart (src/lib/forum/activity.ts): a member's
// live threads and replies per day, counted by dmart's `@created_at|day` grouping, one
// aggregation per scope; a member reads the members-only category's posts and a visitor doesn't
// (dmart refuses them even when asked), deleted posts and other members' posts never count, and
// the day is the date dmart stamped on the post (the one the app shows), whatever zone the runner
// is in. Run it with dmart and the runner under another TZ too (Asia/Baghdad, America/New_York).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import { postsPerDay } from '$lib/forum/activity';
import { buildCalendar, dayOfKey, firstDayOfWeek } from '$lib/model/activity';
import { rolesForForumRole } from '$lib/model/permissions';
import { SPACE, bodyOnly, freshForum, list, reply, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let ann: U, bob: U;
const SCOPES = ['/c/pub', '/c/mem'];
/** The day dmart stamped on ann's posts (the date part of their created_at). */
let stamped: string[] = [];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

async function softDelete(token: string, subpath: string, shortname: string): Promise<void> {
	const r = (await list(admin, subpath, true)).find((x) => x.shortname === shortname);
	if (!r) throw new Error(`${subpath}/${shortname} not found`);
	const res = await req(token, 'update', 'content', subpath, shortname, {
		...bodyOnly({ ...r.attributes.payload.body, deleted: true, body: '' })
	});
	expect(res.status).toBe('success');
}

const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

/** The queries `run` sent. */
async function counted<T>(run: () => Promise<T>): Promise<{ out: T; queries: unknown[] }> {
	vi.mocked(query).mockClear();
	const out = await run();
	return { out, queries: vi.mocked(query).mock.calls.map(([q]) => q) };
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[ann, bob] = await Promise.all([member('itacta'), member('itactb')]);
	// ann: 2 threads and 2 replies in pub (one of them deleted), 1 thread and 1 reply in mem: 5
	const t1 = await thread(ann.token, 'pub', 'general', 'ann 1');
	await thread(ann.token, 'pub', 'movable', 'ann 2');
	await reply(ann.token, `c/pub/general/${t1}`);
	const gone = await reply(ann.token, `c/pub/general/${t1}`);
	await softDelete(ann.token, `c/pub/general/${t1}`, gone);
	const m1 = await thread(ann.token, 'mem', 'lounge', 'ann 3');
	await reply(ann.token, `c/mem/lounge/${m1}`);
	// bob: a thread and a reply under ann's: never ann's
	await thread(bob.token, 'pub', 'general', 'bob 1');
	await reply(bob.token, `c/pub/general/${t1}`);
	// a thread whose deletion the author asked for: not a post either
	const t3 = await thread(ann.token, 'pub', 'general', 'ann gone');
	await softDelete(ann.token, 'c/pub/general', t3);

	const all = [...(await list(admin, '/c/pub')), ...(await list(admin, '/c/mem'))];
	stamped = [
		...new Set(
			all
				.filter((r) => r.attributes.owner_shortname === ann.shortname)
				.map((r) => String(r.attributes.created_at).slice(0, 10))
		)
	];
}, 180_000);

afterAll(async () => {
	for (const u of [ann, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('postsPerDay on the dev dmart', () => {
	it('a member reads every scope: live threads and replies, by the day dmart stamped them', async () => {
		useClient(bob.token);
		const { out, queries } = await counted(() => postsPerDay(ann.shortname, SCOPES));
		expect(queries).toHaveLength(SCOPES.length);
		expect(sum(out)).toBe(5);
		// the days are those of the posts' own created_at (the date the app shows on them)
		expect([...out.keys()].sort()).toEqual(stamped.sort());
		for (const k of out.keys()) expect(dayOfKey(k)).not.toBeNull();
	});

	it('a visitor reads only the public scope, and dmart refuses the members’ one', async () => {
		useClient(null);
		const { out, queries } = await counted(() => postsPerDay(ann.shortname, ['/c/pub']));
		expect(queries).toHaveLength(1);
		expect(sum(out)).toBe(3);
		expect(sum(await postsPerDay(ann.shortname, SCOPES))).toBe(3);
	});

	it('counts nobody else’s posts, and nothing for a member who never posted', async () => {
		useClient(ann.token);
		expect(sum(await postsPerDay(bob.shortname, SCOPES))).toBe(2);
		const quiet = await member('itactc');
		try {
			expect(await postsPerDay(quiet.shortname, SCOPES)).toEqual(new Map());
		} finally {
			await req(admin, 'delete', 'user', 'users', quiet.shortname, {}, 'management');
		}
	});

	it('draws a calendar whose today holds the posts made now', async () => {
		useClient(bob.token);
		const counts = await postsPerDay(ann.shortname, SCOPES);
		// today as dmart dates it: the newest day it stamped
		const today = Math.max(...stamped.map((k) => dayOfKey(k)!));
		const cal = buildCalendar(counts, today, firstDayOfWeek('en'));
		expect(cal.total).toBe(5);
		expect(cal.current).toBe(stamped.length);
		expect(cal.longest).toBeGreaterThanOrEqual(1);
		const days = cal.weeks.flat().filter((d) => d && d.count > 0);
		expect(days.map((d) => d!.key).sort()).toEqual(stamped.sort());
	});
});
