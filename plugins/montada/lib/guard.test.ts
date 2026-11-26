// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { closedReason, mayModerate, plugin, secondsLeft, slowSeconds } from './guard.mjs';

const ROLE = 'rabcd1234';

describe('who may reply under a closed thread', () => {
	const base = { space: 'montada', tier: 'pub', category: 'general', customRoles: [] };

	it('forum admins anywhere, moderators outside the private tier', () => {
		expect(mayModerate({ ...base, roles: ['montada_member', 'montada_admin'] })).toBe(true);
		expect(mayModerate({ ...base, roles: ['montada_moderator'] })).toBe(true);
		expect(mayModerate({ ...base, tier: 'priv', roles: ['montada_moderator'] })).toBe(false);
		expect(mayModerate({ ...base, tier: 'priv', roles: ['montada_admin'] })).toBe(true);
		expect(mayModerate({ ...base, roles: ['montada_member'] })).toBe(false);
		expect(mayModerate({ ...base, roles: ['other_admin'] })).toBe(false);
		expect(mayModerate({ ...base, roles: null })).toBe(false);
	});

	it('a held custom role applied at Moderate on that category, not retired', () => {
		const role = (o: Record<string, unknown>) => ({
			key: ROLE,
			applied: { general: 'moderate' },
			...o
		});
		const roles = ['montada_member', `montada_cr_${ROLE}`];
		expect(mayModerate({ ...base, roles, customRoles: [role({})] })).toBe(true);
		expect(mayModerate({ ...base, roles, customRoles: [role({ retired: true })] })).toBe(false);
		expect(
			mayModerate({ ...base, roles, customRoles: [role({ applied: { general: 'start' } })] })
		).toBe(false);
		// powers not applied yet are not what the server grants
		expect(
			mayModerate({
				...base,
				roles,
				customRoles: [role({ applied: null, powers: { general: 'moderate' } })]
			})
		).toBe(false);
		expect(
			mayModerate({ ...base, roles, customRoles: [role({ applied: { other: 'moderate' } })] })
		).toBe(false);
		expect(mayModerate({ ...base, roles: ['montada_member'], customRoles: [role({})] })).toBe(
			false
		);
	});

	it('a thread is closed when locked or deleted', () => {
		expect(closedReason({ locked: true })).toBe('locked');
		expect(closedReason({ deleted: true })).toBe('deleted');
		expect(closedReason({ locked: false })).toBeNull();
		expect(closedReason(undefined)).toBeNull();
	});
});

interface World {
	settings?: unknown;
	thread?: Record<string, unknown> | null;
	roles?: string[] | null;
	fail?: 'settings' | 'load_user';
}

function world(w: World) {
	const calls: string[] = [];
	const ctx = {
		space: 'montada',
		log: () => {},
		settings: async () => {
			if (w.fail === 'settings') throw new Error('callback refused');
			return w.settings ?? { features: { follow_alerts: true }, custom_roles: [] };
		},
		loadEntry: async () => {
			calls.push('load_entry');
			return w.thread === null ? null : { shortname: 't1', payload: { body: w.thread ?? {} } };
		},
		callback: async (op: string) => {
			calls.push(op);
			if (w.fail === 'load_user') throw new Error('stdin closed');
			return w.roles === null ? { user: null } : { shortname: 'carol', roles: w.roles ?? [] };
		}
	};
	return { ctx, calls };
}

const ev = (o: Record<string, unknown> = {}) => ({
	space_name: 'montada',
	subpath: '/c/pub/general/t1',
	shortname: 'r1',
	action_type: 'create',
	resource_type: 'content',
	schema_shortname: 'reply',
	user_shortname: 'carol',
	...o
});

const judge = (e: unknown, w: World) => plugin.hook!(e, world(w).ctx);

describe('the guard hook', () => {
	it("refuses a member's reply under a locked or deleted thread", async () => {
		expect(await judge(ev(), { thread: { locked: true }, roles: ['montada_member'] })).toEqual({
			status: 'error',
			message: 'thread is locked'
		});
		expect(await judge(ev(), { thread: { deleted: true }, roles: ['montada_member'] })).toEqual({
			status: 'error',
			message: 'thread is deleted'
		});
	});

	it('keeps refusing while the forum’s notifications are off (locks are not notifications)', async () => {
		expect(
			await judge(ev(), {
				thread: { locked: true },
				roles: ['montada_member'],
				settings: { features: { follow_alerts: true, notifications: false } }
			})
		).toEqual({ status: 'error', message: 'thread is locked' });
	});

	it("lets a moderator's reply through, and every reply under an open thread", async () => {
		const ok = { status: 'ok' };
		expect(await judge(ev(), { thread: { locked: true }, roles: ['montada_moderator'] })).toEqual(
			ok
		);
		expect(await judge(ev(), { thread: {}, roles: ['montada_member'] })).toEqual(ok);
		// an approver's move from the queue is judged as the approver
		expect(
			await judge(
				ev({ action_type: 'move', attributes: { src_subpath: '/pending/nu/general/t1' } }),
				{ thread: { locked: true }, roles: ['montada_moderator'] }
			)
		).toEqual(ok);
	});

	it('judges nothing while follow alerts are off, nor threads, nor moves inside /c', async () => {
		const ok = { status: 'ok' };
		const locked = { thread: { locked: true }, roles: ['montada_member'] };
		expect(await judge(ev(), { ...locked, settings: { features: {} } })).toEqual(ok);
		expect(
			await judge(ev({ subpath: '/c/pub/general', schema_shortname: 'thread_x' }), locked)
		).toEqual(ok);
		expect(
			await judge(ev({ action_type: 'move', attributes: { src_subpath: '/c/pub/old/t1' } }), locked)
		).toEqual(ok);
	});

	it('fails open: an unreadable thread, account or settings, or a failing callback, is ok', async () => {
		const ok = { status: 'ok' };
		expect(await judge(ev(), { thread: null, roles: ['montada_member'] })).toEqual(ok);
		expect(await judge(ev(), { thread: { locked: true }, roles: null })).toEqual(ok);
		expect(await judge(ev(), { thread: { locked: true }, fail: 'load_user' })).toEqual(ok);
		expect(await judge(ev(), { thread: { locked: true }, fail: 'settings' })).toEqual(ok);
		// and the plugin's reply to a thrown error is ok too
		expect(plugin.failed!(new Error('x'), 'hook')).toEqual(ok);
	});
});

describe('slow mode', () => {
	it('reads only the offered intervals', () => {
		expect([10, 30, 60, 300, 900, 3600].map(slowSeconds)).toEqual([10, 30, 60, 300, 900, 3600]);
		for (const v of [0, 5, 61, -10, '60', null, undefined, 1.5]) expect(slowSeconds(v)).toBe(0);
	});

	it('counts the seconds left from the newest post, between 1 and the interval', () => {
		const at = '2026-12-10T08:00:00.123456';
		const t = Date.parse('2026-12-10T08:00:00.123');
		expect(secondsLeft({ interval: 60, lastAt: at, now: t + 18_000 })).toBe(42);
		expect(secondsLeft({ interval: 60, lastAt: at, now: t + 59_999 })).toBe(1);
		expect(secondsLeft({ interval: 60, lastAt: at, now: t + 120_000 })).toBe(1);
		// a clock behind the post's, or no readable time: the whole interval
		expect(secondsLeft({ interval: 60, lastAt: at, now: t - 5_000 })).toBe(60);
		expect(secondsLeft({ interval: 60, lastAt: null, now: t })).toBe(60);
	});

	interface Slow {
		ready?: boolean;
		category?: unknown;
		thread?: Record<string, unknown>;
		roles?: string[];
		newest?: Record<string, unknown> | null;
		queryFails?: boolean;
	}
	const NOW = Date.parse('2026-12-10T08:00:30.000');
	function slowWorld(w: Slow) {
		const queries: Record<string, unknown>[] = [];
		const ctx = {
			space: 'montada',
			conf: { settings_ttl_ms: 0 },
			now: () => NOW,
			log: () => {},
			settings: async () => ({ features: {}, custom_roles: [] }),
			marker: async () => w.ready !== false,
			loadEntry: async (subpath: string, shortname: string) => {
				if (subpath === '/categories')
					return { shortname, payload: { body: { slow_mode_seconds: w.category } } };
				return { shortname, payload: { body: w.thread ?? {} } };
			},
			callback: async (op: string, args: Record<string, unknown>) => {
				if (op === 'load_user') return { shortname: 'carol', roles: w.roles ?? ['montada_member'] };
				if (op === 'query') {
					queries.push(args);
					if (w.queryFails) throw new Error('callback refused');
					if (w.newest === null) return { status: 'success', records: [] };
					const created = { created_at: '2026-12-10T08:00:12.000000', ...(w.newest ?? {}) };
					return { status: 'success', records: [{ attributes: created }] };
				}
				throw new Error(op);
			}
		};
		return { ctx, queries };
	}
	const slow = async (e: unknown, w: Slow) => {
		const x = slowWorld(w);
		return { r: await plugin.hook!(e, x.ctx), queries: x.queries };
	};
	const newThread = (o: Record<string, unknown> = {}) =>
		ev({ subpath: '/c/pub/general', shortname: 't9', schema_shortname: 'thread_question', ...o });

	it('refuses a member’s second post in the category within the interval, with the seconds left', async () => {
		const x = await slow(newThread(), { category: 60 });
		expect(x.r).toEqual({ status: 'error', message: 'montada:slow:42' });
		expect(x.queries[0]).toMatchObject({
			subpath: '/c/pub/general',
			exact_subpath: false,
			filter_types: ['content'],
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: 1,
			search: '@owner_shortname:carol @created_at:[' + (NOW - 60_000) + ' 32503679999000]'
		});
		const r = await slow(ev(), { category: 60 });
		expect(r.r).toEqual({ status: 'error', message: 'montada:slow:42' });
	});

	it('a thread’s own interval wins, counted among its replies', async () => {
		const x = await slow(ev(), { category: 3600, thread: { slow_mode_seconds: 30 } });
		expect(x.r).toEqual({ status: 'error', message: 'montada:slow:12' });
		expect(x.queries[0]).toMatchObject({ subpath: '/c/pub/general/t1', exact_subpath: true });
	});

	it('lets through: no recent post, staff, no interval, before the marker, a move, a failure', async () => {
		const ok = { status: 'ok' };
		expect((await slow(newThread(), { category: 60, newest: null })).r).toEqual(ok);
		expect((await slow(newThread(), { category: 60, roles: ['montada_moderator'] })).r).toEqual(ok);
		expect((await slow(newThread(), { category: 0 })).r).toEqual(ok);
		expect((await slow(newThread(), { category: 45 })).r).toEqual(ok);
		const before = await slow(newThread(), { category: 60, ready: false });
		expect(before.r).toEqual(ok);
		expect(before.queries).toEqual([]);
		const moved = ev({
			action_type: 'move',
			attributes: { src_subpath: '/pending/carol/general/t1' }
		});
		expect((await slow(moved, { category: 60 })).r).toEqual(ok);
		expect((await slow(newThread(), { category: 60, queryFails: true })).r).toEqual(ok);
		// not a post: a record of another schema
		expect((await slow(newThread({ schema_shortname: 'note' }), { category: 60 })).r).toEqual(ok);
	});
});
