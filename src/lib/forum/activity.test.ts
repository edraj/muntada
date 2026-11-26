import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ query: vi.fn() }));

import { query } from '$lib/dmart/client';
import { LOOKBACK_DAYS } from '$lib/model/activity';
import { DAY_GROUPS, postsPerDay } from './activity';
import { LIVE_POST } from './postCounts';

const rows = (m: Record<string, number>) => ({
	records: Object.entries(m).map(([k, n]) => ({
		resource_type: 'content',
		shortname: 'aggregation',
		subpath: 'c',
		attributes: { created_at_day: k, n }
	})),
	total: Object.keys(m).length
});

beforeEach(() => vi.mocked(query).mockReset());

describe('postsPerDay', () => {
	it('asks once per scope: the member’s live posts since the window, by day', async () => {
		vi.mocked(query).mockResolvedValue(rows({}) as never);
		const now = new Date('2026-12-10T12:00:00Z');
		await postsPerDay('ann', ['/c/pub', '/c/mem'], now);
		expect(query).toHaveBeenCalledTimes(2);
		const asked = vi.mocked(query).mock.calls.map(([q]) => q);
		expect(asked.map((q) => q.subpath)).toEqual(['/c/pub', '/c/mem']);
		const from = now.getTime() - (LOOKBACK_DAYS + 1) * 86_400_000;
		for (const q of asked) {
			expect(q).toMatchObject({
				type: 'aggregation',
				filter_types: ['content'],
				aggregation_data: {
					group_by: ['@created_at|day'],
					reducers: [{ reducer_name: 'count', alias: 'n' }]
				},
				limit: DAY_GROUPS
			});
			expect(q.search).toBe(
				`@owner_shortname:ann ${LIVE_POST} @created_at:[${from} 32503679999000]`
			);
		}
		// every day of the window fits in one answer
		expect(DAY_GROUPS).toBeGreaterThan(LOOKBACK_DAYS + 2);
	});

	it('adds up the scopes’ counts per day', async () => {
		vi.mocked(query)
			.mockResolvedValueOnce(rows({ '2026-12-10': 2, '2026-03-12': 1 }) as never)
			.mockResolvedValueOnce(rows({ '2026-12-10': 1 }) as never);
		expect(await postsPerDay('ann', ['/c/pub', '/c/mem'])).toEqual(
			new Map([
				['2026-12-10', 3],
				['2026-03-12', 1]
			])
		);
	});

	it('reads nothing for a name that is not a username, or without scopes', async () => {
		expect(await postsPerDay('a b|c', ['/c/pub'])).toEqual(new Map());
		expect(await postsPerDay('x:y', ['/c/pub'])).toEqual(new Map());
		expect(await postsPerDay('ann', [])).toEqual(new Map());
		expect(query).not.toHaveBeenCalled();
	});

	it('refuses an answer without days, rather than show a year without posts', async () => {
		vi.mocked(query).mockResolvedValue({
			records: [
				{ resource_type: 'content', shortname: 'aggregation', subpath: 'c', attributes: { n: 4 } }
			],
			total: 1
		} as never);
		await expect(postsPerDay('ann', ['/c/pub'])).rejects.toThrow();
	});

	it('fails when a scope’s read fails', async () => {
		vi.mocked(query)
			.mockResolvedValueOnce(rows({ '2026-12-10': 2 }) as never)
			.mockRejectedValueOnce(new Error('rate limited'));
		await expect(postsPerDay('ann', ['/c/pub', '/c/mem'])).rejects.toThrow('rate limited');
	});
});
