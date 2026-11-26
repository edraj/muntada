/* eslint-disable @typescript-eslint/no-explicit-any */
// The dashboard's weekly series (src/lib/forum/admin/analytics.ts) against the dev dmart, as a
// forum admin of the throwaway ITTEST_SPACE (`ittest`): the trimmed reads (one jq search per series)
// count what the week-by-week counters count, a week bound falling between two real threads.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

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

import { query, type Q } from '$lib/dmart/client';
import { weekBuckets, weeklySeries, dmartDate } from '$lib/forum/admin/analytics';
import { parseDmartDate } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { SPACE, freshForum, list, reply, req, thread, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let fa: U;
const everyone: string[] = [];
const created: string[] = [];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	const member = await registerUser('itanm');
	fa = await registerUser('itanfa');
	everyone.push(member.shortname, fa.shortname);
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	await grantRoles(member.shortname, rolesForForumRole(SPACE, 'member'));
	const a = await thread(admin, 'pub', 'general', 'A');
	await reply(admin, `c/pub/general/${a}`, 'on A');
	await sleep(1500);
	const b = await thread(admin, 'pub', 'general', 'B');
	await reply(admin, `c/pub/general/${b}`, 'on B');
	created.push(a, b);
	useClient(fa.token);
}, 60_000);

afterEach(() => {
	vi.useRealTimers();
});

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

/** The series' queries as the dashboard sends them (the counters' side). */
const SERIES: { q: Q; opts?: { space: string } }[] = [
	{
		q: {
			subpath: '/c',
			filter_types: ['content'],
			search: '@payload.schema_shortname:thread_*'
		}
	},
	{ q: { subpath: '/c', filter_types: ['content'], filter_schema_names: ['reply'] } },
	{
		q: { subpath: '/users', filter_types: ['user'], search: `@roles:${SPACE}_member` },
		opts: { space: 'management' }
	}
];

describe('weeklySeries on the dev dmart', () => {
	it('the trimmed reads count, week by week, what the counters count', async () => {
		const threads = await list(admin, '/c/pub/general', true);
		const at = (sn: string) => {
			const r = threads.find((x: any) => x.shortname === sn);
			if (!r) throw new Error(`thread ${sn} not found`);
			return parseDmartDate(String(r.attributes.created_at)).getTime();
		};
		const [a, b] = created.map(at);
		expect(b - a).toBeGreaterThan(1000);
		// the bound between the last two weeks falls between threads A and B
		const now = new Date(Math.round((a + b) / 2) + 7 * 24 * 3600_000);
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(now);

		vi.mocked(query).mockClear();
		const s = await weeklySeries(2);
		const sent = vi.mocked(query).mock.calls.map(([q]) => q);
		// one trimmed search per series, no counters
		expect(sent).toHaveLength(3);
		for (const q of sent)
			expect(q).toMatchObject({ type: 'search', jq_filter: expect.any(String) });

		const counted = await Promise.all(
			weekBuckets(now, 2).map(async (w) => {
				const [threads, replies, members] = await Promise.all(
					SERIES.map(
						async ({ q, opts }) =>
							(
								await query(
									{
										...q,
										type: 'counters',
										from_date: dmartDate(w.from),
										to_date: dmartDate(new Date(w.to.getTime() - 1))
									},
									opts
								)
							).total
					)
				);
				return { week: w.from, threads, replies, members };
			})
		);
		expect(s).toEqual(counted);
		// A and its reply in the first week, B and its reply in the second
		expect(s[0].threads).toBeGreaterThanOrEqual(1);
		expect(s[1]).toMatchObject({ threads: 1, replies: 1 });
	});
});
