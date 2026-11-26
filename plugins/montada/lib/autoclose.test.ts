// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { AUTO_CLOSE_DAYS as MODEL_DAYS, autoCloseDaysOf } from '../../../src/lib/model/autoClose';
import {
	AUTO_CLOSE_DAYS,
	CLOSE_EVERY_MS,
	CLOSE_MAX,
	CLOSE_PAGE,
	CLOSE_SCAN,
	autoCloseCategories,
	autoCloseDays,
	autoCloseLog,
	createAutoClose,
	eventNotOver,
	keptOpen
} from './autoclose.mjs';
import { concernsAutoClose } from './jobs.mjs';

const NOW = Date.parse('2026-12-10T10:00:00Z');
const DAY = 86_400_000;

interface T {
	shortname: string;
	updatedAt: number;
	owner?: string;
	body?: Record<string, unknown>;
	schema?: string;
	/** when its newest reply was written or changed */
	replyAt?: number;
}
interface Cat {
	key: string;
	tier?: string;
	days?: unknown;
	threads: T[];
	/** its list can't be read */
	broken?: boolean;
}

const rec = (t: T, path: string) => ({
	shortname: t.shortname,
	subpath: path,
	attributes: {
		owner_shortname: t.owner ?? 'alice',
		payload: {
			content_type: 'json',
			schema_shortname: t.schema ?? 'thread_discussion',
			body: { title: `About ${t.shortname}`, body: 'x', ...(t.body ?? {}) }
		}
	}
});

/** A fake dmart: the categories and their threads, what the jobs account sees of them. */
interface World {
	cats: Cat[];
	ready?: boolean;
	modlog?: boolean;
	clock: { t: number };
	failPatch?: (shortname: string) => boolean;
	failReplies?: (shortname: string) => boolean;
}

function fakeRest(o: World) {
	const calls: { op: string; args: any[] }[] = [];
	const logs: any[] = [];
	const ok = (x: Record<string, unknown> = {}) => ({ status: 'success', ...x });
	const rest = {
		calls,
		logs,
		async query(q: any) {
			calls.push({ op: 'query', args: [q] });
			if (q.subpath === '/categories')
				return ok({
					records: o.cats.map((c) => ({
						shortname: c.key,
						attributes: { payload: { body: { tier: c.tier ?? 'pub', auto_close_days: c.days } } }
					}))
				});
			const p = String(q.subpath).split('/').filter(Boolean);
			const cat = o.cats.find((c) => c.key === p[2]);
			if (!cat) return ok({ records: [] });
			if (p.length === 3) {
				if (cat.broken) return { status: 'failed', error: { message: 'boom' } };
				const cutoff = Number(/@updated_at:\[0 (\d+)\]/.exec(q.search)![1]);
				const list = cat.threads
					.filter(
						(t) =>
							t.updatedAt <= cutoff &&
							t.body?.locked !== true &&
							t.body?.pinned !== true &&
							t.body?.deleted !== true
					)
					.sort((a, b) => a.updatedAt - b.updatedAt);
				return ok({
					records: list
						.slice(q.offset ?? 0, (q.offset ?? 0) + q.limit)
						.map((t) => rec(t, q.subpath))
				});
			}
			// a thread's replies changed since the bound
			const t = cat.threads.find((x) => x.shortname === p[3]);
			if (o.failReplies?.(p[3])) return { status: 'failed', error: { message: 'no' } };
			const from = Number(/@updated_at:\[(\d+) /.exec(q.search)![1]);
			return ok({
				records: t?.replyAt !== undefined && t.replyAt >= from ? [{ shortname: 'r' }] : []
			});
		},
		async request(type: string, r: any) {
			calls.push({ op: type, args: [r] });
			if (type === 'patch') {
				if (o.failPatch?.(r.shortname)) return { status: 'failed', error: { message: 'refused' } };
				const cat = o.cats.find((c) => c.key === r.subpath.split('/')[3]);
				const t = cat?.threads.find((x) => x.shortname === r.shortname);
				if (t) {
					t.body = { ...(t.body ?? {}), ...r.attributes.payload.body };
					t.updatedAt = o.clock.t;
				}
			}
			if (type === 'create') logs.push(r.attributes.payload.body);
			return ok();
		},
		async entry(_rt: string, subpath: string, shortname: string) {
			calls.push({ op: 'entry', args: [subpath, shortname] });
			if (shortname === 'auto_close_ready') return o.ready === false ? null : { shortname };
			if (shortname === 'modlog_ready') return o.modlog === false ? null : { shortname };
			return null;
		}
	};
	return rest;
}

const old = (n: number, extra: Partial<T> = {}): T => ({
	shortname: `t${n}`,
	updatedAt: NOW - 40 * DAY + n,
	...extra
});
const locked = (c: Cat) => c.threads.filter((t) => t.body?.locked === true).map((t) => t.shortname);

function jobs(o: World) {
	const rest = fakeRest(o);
	const ac = createAutoClose({ rest, now: () => o.clock.t });
	return { rest, ac };
}

describe('what auto-close reads', () => {
	it('offers the same days as the app, and reads nothing else as a setting', () => {
		expect([...AUTO_CLOSE_DAYS]).toEqual([...MODEL_DAYS]);
		for (const d of AUTO_CLOSE_DAYS) expect(autoCloseDays(d)).toBe(d);
		for (const v of [0, 1, 8, -7, '7', null, undefined, 7.5, NaN]) {
			expect(autoCloseDays(v)).toBeNull();
			expect(autoCloseDaysOf(v)).toBeNull();
		}
	});

	it('an event is not over until its end, or an hour after a start without one', () => {
		expect(eventNotOver({ start: NOW + 1 }, NOW)).toBe(true);
		expect(eventNotOver({ start: NOW - 30 * 60_000 }, NOW)).toBe(true);
		expect(eventNotOver({ start: NOW - 2 * 3_600_000 }, NOW)).toBe(false);
		expect(eventNotOver({ start: NOW - 10 * DAY, end: NOW + 1 }, NOW)).toBe(true);
		expect(eventNotOver({ start: NOW - 10 * DAY, end: NOW }, NOW)).toBe(false);
		expect(eventNotOver(null, NOW)).toBe(false);
		expect(eventNotOver({ start: 'soon' }, NOW)).toBe(false);
	});

	it('keeps open what is no thread, pinned, closed, deleted or an event not over yet', () => {
		const r = (body: Record<string, unknown>, schema = 'thread_discussion') =>
			rec({ shortname: 'x', updatedAt: 0, body, schema }, '/c/pub/general');
		expect(keptOpen(r({}), NOW)).toBeNull();
		expect(keptOpen(r({ event: { start: NOW - 10 * DAY } }), NOW)).toBeNull();
		expect(keptOpen(r({}, 'reply'), NOW)).toBe('not_thread');
		expect(keptOpen(r({ pinned: true }), NOW)).toBe('pinned');
		expect(keptOpen(r({ locked: true }), NOW)).toBe('locked');
		expect(keptOpen(r({ deleted: true }), NOW)).toBe('deleted');
		expect(keptOpen(r({ event: { start: NOW + DAY } }), NOW)).toBe('event');
		expect(keptOpen({ shortname: 'x' }, NOW)).toBe('not_thread');
	});

	it('the categories that close threads, by key, with a valid tier and setting', () => {
		const c = (key: string, body: Record<string, unknown>) => ({
			shortname: key,
			attributes: { payload: { body } }
		});
		expect(
			autoCloseCategories([
				c('zeta', { tier: 'mem', auto_close_days: 30 }),
				c('alpha', { tier: 'priv', auto_close_days: 7 }),
				c('off', { tier: 'pub' }),
				c('odd', { tier: 'pub', auto_close_days: 3 }),
				c('notier', { tier: 'nope', auto_close_days: 7 }),
				c('Bad Key', { tier: 'pub', auto_close_days: 7 })
			])
		).toEqual([
			{ key: 'alpha', tier: 'priv', days: 7 },
			{ key: 'zeta', tier: 'mem', days: 30 }
		]);
	});

	it('logs a close as a lock by the forum, marked automatic, private in a private category', () => {
		expect(
			autoCloseLog({
				tier: 'priv',
				category: 'team',
				shortname: 't1',
				owner: 'alice',
				title: 'Hello',
				days: 30
			})
		).toEqual({
			action: 'lock',
			member: 'alice',
			target: { subpath: '/c/priv/team', shortname: 't1' },
			title: 'Hello',
			category: 'team',
			reason: '',
			detail: { auto: true, days: 30 },
			private: true
		});
	});

	it('a category change (not the jobs’ own) starts a cycle', () => {
		const e = (o: Record<string, unknown>) => ({ space_name: 'montada', ...o });
		expect(
			concernsAutoClose(e({ subpath: '/categories', user_shortname: 'admin' }), 'montada')
		).toBe(true);
		expect(
			concernsAutoClose(e({ subpath: 'categories/', user_shortname: 'montada_jobs' }), 'montada')
		).toBe(false);
		expect(concernsAutoClose(e({ subpath: '/c/pub/general' }), 'montada')).toBe(false);
		expect(concernsAutoClose(e({ subpath: '/categories' }), 'other')).toBe(false);
	});
});

describe('a pass', () => {
	it('does nothing until "Update forum" has added auto-close', async () => {
		const cat: Cat = { key: 'general', days: 30, threads: [old(1)] };
		const { rest, ac } = jobs({ cats: [cat], ready: false, clock: { t: NOW } });
		expect(await ac.run()).toMatchObject({ ran: false, closed: 0 });
		expect(locked(cat)).toEqual([]);
		expect(rest.calls.filter((c) => c.op === 'query')).toEqual([]);
	});

	it('closes an idle thread with the auto mark and logs it; a recent reply, a pin, an upcoming event or a recent change keep one open', async () => {
		const cat: Cat = {
			key: 'general',
			days: 30,
			threads: [
				old(1),
				old(2, { replyAt: NOW - 2 * DAY }),
				old(3, { body: { pinned: true } }),
				old(4, { body: { event: { start: NOW + 3 * DAY } } }),
				old(5, { body: { event: { start: NOW - 35 * DAY } } }),
				{ shortname: 't6', updatedAt: NOW - 3 * DAY },
				old(7, { replyAt: NOW - 31 * DAY })
			]
		};
		const other: Cat = { key: 'lounge', threads: [old(9)] };
		const { rest, ac } = jobs({ cats: [cat, other], clock: { t: NOW } });
		const r = await ac.run();
		expect(r).toMatchObject({ ran: true, closed: 3, more: false });
		expect(locked(cat).sort()).toEqual(['t1', 't5', 't7']);
		expect(locked(other)).toEqual([]);
		expect(cat.threads[0].body).toMatchObject({
			locked: true,
			closed_reason: 'auto',
			closed_days: 30
		});
		// a patch of the mark only: nothing else of the thread is written
		const patch = rest.calls.find((c) => c.op === 'patch')!.args[0];
		expect(patch.attributes).toEqual({
			payload: {
				content_type: 'json',
				body: { locked: true, closed_reason: 'auto', closed_days: 30 }
			}
		});
		expect(rest.logs).toHaveLength(3);
		expect(rest.logs[0]).toMatchObject({
			action: 'lock',
			member: 'alice',
			target: { subpath: '/c/pub/general', shortname: 't1' },
			detail: { auto: true, days: 30 },
			private: false
		});
		// one reply query per thread it looked at past the kept-open ones, at most
		const replyQueries = rest.calls.filter(
			(c) => c.op === 'query' && String(c.args[0].subpath).split('/').length === 5
		);
		expect(replyQueries.map((c) => c.args[0].subpath.split('/')[4]).sort()).toEqual([
			't1',
			't2',
			't5',
			't7'
		]);
	});

	it('without the moderation log, it closes and logs nothing', async () => {
		const cat: Cat = { key: 'general', days: 7, threads: [old(1)] };
		const { rest, ac } = jobs({ cats: [cat], modlog: false, clock: { t: NOW } });
		await ac.run();
		expect(locked(cat)).toEqual(['t1']);
		expect(rest.logs).toEqual([]);
	});

	it('locks CLOSE_MAX a run and says there is more; the next runs go on, then the cycle waits', async () => {
		const n = CLOSE_MAX * 2 + 20;
		const cat: Cat = { key: 'general', days: 30, threads: [...Array(n)].map((_, i) => old(i)) };
		const clock = { t: NOW };
		const { ac } = jobs({ cats: [cat], clock });
		expect(await ac.run()).toMatchObject({ closed: CLOSE_MAX, more: true });
		expect(await ac.run()).toMatchObject({ closed: CLOSE_MAX, more: true });
		expect(await ac.run()).toMatchObject({ closed: 20, more: false });
		expect(locked(cat)).toHaveLength(n);
		// a cycle read to its end waits CLOSE_EVERY_MS before the next
		cat.threads.push(old(9999));
		clock.t += 60_000;
		expect(await ac.run()).toMatchObject({ ran: false });
		clock.t += CLOSE_EVERY_MS;
		expect(await ac.run()).toMatchObject({ ran: true, closed: 1 });
	});

	it('a category change starts the next cycle at once', async () => {
		const cat: Cat = { key: 'general', days: 30, threads: [] };
		const clock = { t: NOW };
		const { ac } = jobs({ cats: [cat], clock });
		expect(await ac.run()).toMatchObject({ ran: true, closed: 0 });
		cat.threads.push(old(1));
		clock.t += 1_000;
		expect(await ac.run()).toMatchObject({ ran: false });
		ac.poke();
		expect(await ac.run()).toMatchObject({ ran: true, closed: 1 });
	});

	it('threads it keeps open never hold up the idle ones behind them: each run reads on', async () => {
		// the oldest changes first: many old threads with a recent reply, then idle ones
		const busy = [...Array(CLOSE_SCAN + 130)].map((_, i) => old(i, { replyAt: NOW - DAY }));
		const idle = [...Array(3)].map((_, i) => old(1000 + i));
		const cat: Cat = { key: 'general', days: 30, threads: [...busy, ...idle] };
		const clock = { t: NOW };
		const { rest, ac } = jobs({ cats: [cat], clock });
		const first = await ac.run();
		expect(first).toMatchObject({ closed: 0, looked: CLOSE_SCAN, more: false });
		// at most CLOSE_SCAN reply queries a run
		expect(
			rest.calls.filter(
				(c) => c.op === 'query' && String(c.args[0].subpath).split('/').length === 5
			)
		).toHaveLength(CLOSE_SCAN);
		clock.t += 60_000;
		const second = await ac.run();
		expect(second.closed).toBe(3);
		expect(locked(cat).sort()).toEqual(['t1000', 't1001', 't1002']);
		// the cycle is over: the busy ones are looked at again in the next one only
		expect(await ac.run()).toMatchObject({ ran: false });
	});

	it('a lock dmart refuses, or a thread whose replies can’t be read, is read past', async () => {
		const cat: Cat = {
			key: 'general',
			days: 30,
			threads: [...Array(CLOSE_PAGE + 2)].map((_, i) => old(i))
		};
		const { ac } = jobs({
			cats: [cat],
			clock: { t: NOW },
			failPatch: (s) => Number(s.slice(1)) < 3,
			failReplies: (s) => s === 't3'
		});
		const r = await ac.run();
		expect(r.closed).toBe(CLOSE_PAGE + 2 - 4);
		expect(locked(cat)).not.toContain('t0');
		expect(locked(cat)).not.toContain('t3');
		expect(locked(cat)).toContain(`t${CLOSE_PAGE + 1}`);
	});

	it('a category whose list can’t be read, or a big one, leaves the others their share', async () => {
		const broken: Cat = { key: 'aaa', days: 7, threads: [old(1)], broken: true };
		const big: Cat = {
			key: 'bbb',
			days: 7,
			threads: [...Array(CLOSE_SCAN * 3)].map((_, i) => old(i, { replyAt: NOW }))
		};
		const small: Cat = { key: 'ccc', days: 7, threads: [old(7)] };
		const { ac } = jobs({ cats: [broken, big, small], clock: { t: NOW } });
		const r = await ac.run();
		expect(locked(small)).toEqual(['t7']);
		expect(r.looked).toBeLessThanOrEqual(CLOSE_SCAN);
	});

	it('a failure reading the categories is thrown (the jobs run logs it, and goes on)', async () => {
		const rest = fakeRest({ cats: [], clock: { t: NOW } });
		rest.query = async () => ({ status: 'failed', error: { message: 'down' } }) as any;
		const ac = createAutoClose({ rest, now: () => NOW });
		await expect(ac.run()).rejects.toThrow(/categories/);
	});
});
