import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getEntry: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ getEntry: h.getEntry }));
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));

import { alertHealth, fetchFollowStatus, STALE_DAYS } from './followStatus';

const now = new Date('2026-11-17T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

beforeEach(() => vi.clearAllMocks());

describe('alertHealth', () => {
	it('is off when the plugin is off', () => {
		expect(
			alertHealth({ followAlerts: false, lastSentAt: daysAgo(1), repliesInWindow: 9, now })
		).toBe('off');
	});
	it('is ok when sent 2 days ago', () => {
		expect(
			alertHealth({ followAlerts: true, lastSentAt: daysAgo(2), repliesInWindow: 5, now })
		).toBe('ok');
	});
	it('is stale when last sent 8 days ago and replies came in', () => {
		expect(
			alertHealth({ followAlerts: true, lastSentAt: daysAgo(8), repliesInWindow: 5, now })
		).toBe('stale');
	});
	it('is ok when last sent 8 days ago but nothing needed sending', () => {
		expect(
			alertHealth({ followAlerts: true, lastSentAt: daysAgo(8), repliesInWindow: 0, now })
		).toBe('ok');
	});
	it('is stale when never sent and replies came in', () => {
		expect(alertHealth({ followAlerts: true, lastSentAt: null, repliesInWindow: 3, now })).toBe(
			'stale'
		);
	});
	it('uses a 7 day window', () => {
		expect(STALE_DAYS).toBe(7);
	});
});

describe('fetchFollowStatus', () => {
	it('reads /settings/follow_status', async () => {
		h.getEntry.mockResolvedValue({ payload: { body: { last_sent_at: '2026-11-15T10:00:00Z' } } });
		const s = await fetchFollowStatus();
		expect(h.getEntry).toHaveBeenCalledWith('content', '/settings', 'follow_status');
		expect(s.lastSentAt?.toISOString()).toBe('2026-11-15T10:00:00.000Z');
	});
	it('treats a missing entry as never sent', async () => {
		h.getEntry.mockResolvedValue(null);
		expect(await fetchFollowStatus()).toEqual({ lastSentAt: null });
	});
	it('treats a null or invalid timestamp as never sent', async () => {
		h.getEntry.mockResolvedValue({ payload: { body: { last_sent_at: null } } });
		expect(await fetchFollowStatus()).toEqual({ lastSentAt: null });
		h.getEntry.mockResolvedValue({ payload: { body: { last_sent_at: 'garbage' } } });
		expect(await fetchFollowStatus()).toEqual({ lastSentAt: null });
	});
});
