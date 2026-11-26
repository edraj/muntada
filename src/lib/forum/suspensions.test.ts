import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		type: string;
		status: number | null;
		constructor(message: string, code = 0, type = 'unknown', status: number | null = null) {
			super(message);
			this.code = code;
			this.type = type;
			this.status = status;
		}
	}
	return {
		DmartError,
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		query: vi.fn(),
		getEntry: vi.fn(),
		invalidate: vi.fn(),
		logAction: vi.fn(),
		notifyMember: vi.fn(),
		session: { user: { shortname: 'admin1' } as { shortname: string } | null }
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	create: h.create,
	update: h.update,
	remove: h.remove,
	query: h.query,
	getEntry: h.getEntry
}));
vi.mock('$lib/config', () => ({ getConfig: () => ({ dmartUrl: 'http://x', space: 'montada' }) }));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate, cached: vi.fn() }));
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));
vi.mock('./modlog', () => ({ logAction: h.logAction }));
vi.mock('./notifications', () => ({ notifyMember: h.notifyMember }));

import {
	isSuspendedRoles,
	liftSuspension,
	listSuspensions,
	restoredRoles,
	suspendMember,
	suspendedRoles,
	sweepExpired,
	untilFrom,
	warnMember
} from './suspensions';

const S = 'montada';
const account = (roles: string[]) => ({
	records: [{ shortname: 'bob', attributes: { roles, groups: [] } }],
	total: 1
});

beforeEach(() => {
	vi.clearAllMocks();
	h.session.user = { shortname: 'admin1' };
	h.getEntry.mockResolvedValue(null);
});

describe('roles', () => {
	it('suspending takes off every forum role (ladder, trusted, custom) and keeps the rest', () => {
		expect(
			suspendedRoles(
				['montada_member', 'montada_moderator', 'montada_cr_rabcdefgh', 'montada_trusted', 'x'],
				S
			)
		).toEqual({
			removed: ['montada_member', 'montada_moderator', 'montada_cr_rabcdefgh', 'montada_trusted'],
			next: ['x', 'montada_suspended']
		});
		expect(isSuspendedRoles(['montada_suspended'], S)).toBe(true);
		expect(isSuspendedRoles(['montada_member'], S)).toBe(false);
	});

	it('lifting gives back the stored forum roles only, and the member role in any case', () => {
		expect(
			restoredRoles(
				['montada_suspended'],
				[
					'montada_member',
					'montada_moderator',
					'montada_cr_rabcdefgh',
					'montada_cr_rzzzzzzzz',
					'world',
					'montada_notifier'
				],
				S,
				['rabcdefgh']
			)
		).toEqual(['montada_member', 'montada_moderator', 'montada_cr_rabcdefgh']);
		expect(restoredRoles(['montada_suspended'], [], S, [])).toEqual(['montada_member']);
	});

	it('ends after 1, 3, 7 or 30 days, or at the end of a picked day in the future', () => {
		const now = new Date(2026, 11, 3, 10, 0);
		expect(untilFrom(3, now)).toBe(now.getTime() + 3 * 86_400_000);
		expect(untilFrom('2026-12-10', now)).toBe(new Date(2026, 11, 11).getTime());
		expect(untilFrom('2026-12-02', now)).toBeNull();
		expect(untilFrom('not a date', now)).toBeNull();
	});
});

describe('warnMember', () => {
	it('notifies the member with the reason and logs it; a reason is required', async () => {
		const ref = { subpath: '/c/pub/general', shortname: 't1' };
		await warnMember('bob', '  Stay on topic ', { ref, title: 'Hello' });
		expect(h.notifyMember).toHaveBeenCalledWith('bob', 'warned', {
			target: ref,
			excerpt: 'Stay on topic'
		});
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'warn',
			member: 'bob',
			target: ref,
			title: 'Hello',
			reason: 'Stay on topic'
		});
		await expect(warnMember('bob', '   ')).rejects.toThrow('suspensions.reason_required');
	});
});

describe('suspendMember / liftSuspension', () => {
	it('writes the record (with the roles taken off) before swapping the roles', async () => {
		h.query.mockResolvedValue(account(['montada_member', 'montada_moderator']));
		const until = Date.now() + 86_400_000;
		await suspendMember('bob', until, 'Spam', []);
		expect(h.create).toHaveBeenCalledWith('content', '/standing/bob', 'suspension', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'suspension',
				body: expect.objectContaining({
					until,
					reason: 'Spam',
					roles: ['montada_member', 'montada_moderator']
				})
			}
		});
		expect(h.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ roles: ['montada_suspended'] },
			{ space: 'management' }
		);
		expect(h.create.mock.invocationCallOrder[0]).toBeLessThan(h.update.mock.invocationCallOrder[0]);
		expect(h.notifyMember).toHaveBeenCalledWith(
			'bob',
			'suspended',
			expect.objectContaining({ until, excerpt: 'Spam' })
		);
		expect(h.logAction).toHaveBeenCalledWith(
			expect.objectContaining({ action: 'suspend', member: 'bob', detail: { until } })
		);
	});

	it('logs the action before telling the member (a notice that fails never hides it)', async () => {
		h.query.mockResolvedValue(account(['montada_member']));
		await suspendMember('bob', Date.now() + 86_400_000, 'Spam', []);
		await warnMember('bob', 'x');
		h.query.mockResolvedValue(account(['montada_suspended']));
		h.getEntry.mockResolvedValue({ payload: { body: { until: 1, reason: 'r', roles: [] } } });
		await liftSuspension('bob', []);
		const logs = h.logAction.mock.invocationCallOrder;
		const notes = h.notifyMember.mock.invocationCallOrder;
		expect(logs).toHaveLength(3);
		for (let i = 0; i < 3; i++) expect(logs[i]).toBeLessThan(notes[i]);
	});

	it('refuses yourself, an ended date and an account with foreign roles, writing nothing', async () => {
		h.query.mockResolvedValue(account(['montada_member']));
		await expect(suspendMember('admin1', Date.now() + 1000, 'x', [])).rejects.toMatchObject({
			type: 'self'
		});
		await expect(suspendMember('bob', Date.now() - 1000, 'x', [])).rejects.toThrow(
			'suspensions.until_invalid'
		);
		h.query.mockResolvedValue(account(['montada_member', 'world']));
		await expect(suspendMember('bob', Date.now() + 1000, 'x', [])).rejects.toMatchObject({
			type: 'foreign_roles'
		});
		expect(h.create).not.toHaveBeenCalled();
		expect(h.update).not.toHaveBeenCalled();
	});

	it('a suspended account gets its end and reason changed, its roles left alone', async () => {
		h.query.mockResolvedValue(account(['montada_suspended']));
		h.getEntry.mockResolvedValue({
			payload: { body: { until: 1, reason: 'old', roles: ['montada_member'], since: 5 } }
		});
		await suspendMember('bob', Date.now() + 1000, 'new', []);
		expect(h.update).toHaveBeenCalledTimes(1);
		expect(h.update.mock.calls[0][0]).toBe('content');
		expect(h.update.mock.calls[0][3].payload.body).toMatchObject({
			reason: 'new',
			roles: ['montada_member'],
			since: 5
		});
	});

	it('lifting restores the stored roles, then removes the record, and says so', async () => {
		h.query.mockResolvedValue(account(['montada_suspended']));
		h.getEntry.mockResolvedValue({
			payload: { body: { until: 1, reason: 'r', roles: ['montada_member', 'montada_moderator'] } }
		});
		await liftSuspension('bob', []);
		expect(h.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ roles: ['montada_member', 'montada_moderator'] },
			{ space: 'management' }
		);
		expect(h.remove).toHaveBeenCalledWith('content', '/standing/bob', 'suspension');
		expect(h.update.mock.invocationCallOrder[0]).toBeLessThan(h.remove.mock.invocationCallOrder[0]);
		expect(h.logAction).toHaveBeenCalledWith({ action: 'unsuspend', member: 'bob', detail: {} });
		expect(h.notifyMember).toHaveBeenCalledWith('bob', 'unsuspended', expect.anything());
	});

	it('refuses to lift or re-suspend an account whose record is missing, writing nothing', async () => {
		h.query.mockResolvedValue(account(['montada_suspended']));
		h.getEntry.mockResolvedValue(null);
		await expect(liftSuspension('bob', [])).rejects.toMatchObject({ type: 'record_missing' });
		await expect(suspendMember('bob', Date.now() + 1000, 'x', [])).rejects.toMatchObject({
			type: 'record_missing'
		});
		expect(h.update).not.toHaveBeenCalled();
		expect(h.create).not.toHaveBeenCalled();
		expect(h.remove).not.toHaveBeenCalled();
		expect(h.logAction).not.toHaveBeenCalled();
	});

	it('takes the record back when the role swap fails', async () => {
		h.query.mockResolvedValue(account(['montada_member']));
		h.update.mockRejectedValueOnce(new Error('refused'));
		await expect(suspendMember('bob', Date.now() + 1000, 'x', [])).rejects.toThrow('refused');
		expect(h.create).toHaveBeenCalledTimes(1);
		expect(h.remove).toHaveBeenCalledWith('content', '/standing/bob', 'suspension');
		expect(h.logAction).not.toHaveBeenCalled();
	});

	it('keeps the record when the role write reached dmart and only its answer was lost', async () => {
		// read before: a member; read again after the failed write: suspended (the write landed)
		h.query
			.mockResolvedValueOnce(account(['montada_member']))
			.mockResolvedValueOnce(account(['montada_suspended']));
		h.update.mockRejectedValueOnce(new Error('network'));
		await expect(suspendMember('bob', Date.now() + 1000, 'x', [])).rejects.toThrow('network');
		expect(h.create).toHaveBeenCalledTimes(1);
		expect(h.remove).not.toHaveBeenCalled();
		expect(h.query).toHaveBeenCalledTimes(2);
	});

	it('keeps the record when the account can’t be read again either', async () => {
		h.query
			.mockResolvedValueOnce(account(['montada_member']))
			.mockRejectedValueOnce(new Error('offline'));
		h.update.mockRejectedValueOnce(new Error('network'));
		await expect(suspendMember('bob', Date.now() + 1000, 'x', [])).rejects.toThrow('network');
		expect(h.remove).not.toHaveBeenCalled();
	});

	it('an expired lift reads the end again: a suspension extended meanwhile stays', async () => {
		const now = Date.now();
		h.query.mockResolvedValue(account(['montada_suspended']));
		h.getEntry.mockResolvedValue({
			payload: { body: { until: now + 3_600_000, reason: 'longer', roles: ['montada_member'] } }
		});
		expect(await liftSuspension('bob', [], { expired: true, now })).toBe(false);
		expect(h.update).not.toHaveBeenCalled();
		expect(h.remove).not.toHaveBeenCalled();
		expect(h.logAction).not.toHaveBeenCalled();
		expect(h.notifyMember).not.toHaveBeenCalled();
		// lifted by hand, the end doesn't matter
		expect(await liftSuspension('bob', [])).toBe(true);
		expect(h.remove).toHaveBeenCalledTimes(1);
	});

	it('the sweep leaves a suspension extended between its re-read and the lift', async () => {
		const now = Date.now();
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/standing'
				? {
						records: [
							{
								shortname: 'suspension',
								subpath: '/standing/bob',
								attributes: { payload: { body: { until: now - 1, reason: 'a', roles: [] } } }
							}
						],
						total: 1
					}
				: account(['montada_suspended'])
		);
		const body = (until: number) => ({
			payload: { body: { until, reason: 'a', roles: ['montada_member'] } }
		});
		h.getEntry.mockResolvedValueOnce(body(now - 1)).mockResolvedValue(body(now + 3_600_000));
		expect(await sweepExpired([], new Date(now))).toEqual([]);
		expect(h.update).not.toHaveBeenCalled();
	});

	it('lists every suspension, soonest end first, page by page', async () => {
		const rec = (user: string, until: number) => ({
			shortname: 'suspension',
			subpath: `/standing/${user}`,
			attributes: { payload: { body: { until, reason: '', roles: [] } } }
		});
		const page1 = Array.from({ length: 100 }, (_, i) => rec(`u${i}`, 1000 + i));
		h.query
			.mockResolvedValueOnce({ records: page1, total: 101 })
			.mockResolvedValueOnce({ records: [rec('last', 5000)], total: 101 });
		const all = await listSuspensions();
		expect(all).toHaveLength(101);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			sort_by: 'payload.body.until',
			sort_type: 'ascending',
			offset: 0
		});
		expect(h.query.mock.calls[1][0]).toMatchObject({ offset: 100 });
	});

	it('the sweep re-reads each record and skips one another tab lifted meanwhile', async () => {
		const now = Date.now();
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/standing'
				? {
						records: [
							{
								shortname: 'suspension',
								subpath: '/standing/bob',
								attributes: { payload: { body: { until: now - 1, reason: 'a', roles: [] } } }
							}
						],
						total: 1
					}
				: account(['montada_member'])
		);
		h.getEntry.mockResolvedValue(null);
		expect(await sweepExpired([], new Date(now))).toEqual([]);
		expect(h.update).not.toHaveBeenCalled();
		expect(h.logAction).not.toHaveBeenCalled();
	});

	it('the sweep lifts only the suspensions whose end has passed', async () => {
		const now = Date.now();
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/standing'
				? {
						records: [
							{
								shortname: 'suspension',
								subpath: '/standing/bob',
								attributes: { payload: { body: { until: now - 1, reason: 'a', roles: [] } } }
							},
							{
								shortname: 'suspension',
								subpath: 'standing/eve',
								attributes: { payload: { body: { until: now + 60_000, reason: 'b', roles: [] } } }
							}
						],
						total: 2
					}
				: account(['montada_suspended'])
		);
		h.getEntry.mockResolvedValue({
			payload: { body: { until: now - 1, reason: 'a', roles: ['montada_member'] } }
		});
		expect(await sweepExpired([], new Date(now))).toEqual(['bob']);
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'unsuspend',
			member: 'bob',
			detail: { expired: true }
		});
	});
});
