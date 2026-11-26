import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => {
	const h = {
		invalidate: vi.fn(),
		forgetProfile: vi.fn(),
		load: vi.fn(async () => {}),
		coverage: (() => false) as (subpath: string) => boolean,
		setLiveCoverage: vi.fn((fn: (subpath: string) => boolean) => {
			h.coverage = fn;
		})
	};
	return h;
});

vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://d:8383', space: 'montada' })
}));
vi.mock('./cache.svelte', () => ({
	invalidate: h.invalidate,
	setLiveCoverage: h.setLiveCoverage
}));
vi.mock('$lib/forum/profiles', () => ({ forgetProfile: h.forgetProfile }));
vi.mock('./forum.svelte', () => ({ forum: { load: h.load } }));

import { inboxPath } from '$lib/model/paths';
import { live, parseLiveEvent, type LiveEvent } from './live.svelte';

const ev = (subpath: string, extra: Partial<LiveEvent> = {}): LiveEvent => ({
	space: 'montada',
	subpath,
	shortname: 'x',
	action_type: 'create',
	owner_shortname: 'bob',
	...extra
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers();
	// the top of each retry's jitter range: the exact 1 s, 2 s, 4 s … steps below
	vi.spyOn(Math, 'random').mockReturnValue(1);
	live.disconnect(); // fresh timers/state for every test
});
afterEach(() => {
	vi.useRealTimers();
	vi.mocked(Math.random).mockRestore();
});

describe('parseLiveEvent', () => {
	it('reads an event and normalizes the subpath', () => {
		const raw = JSON.stringify({
			type: 'notification_subscription',
			message: {
				title: 'updated',
				subpath: 'c/pub/general',
				space: 'montada',
				shortname: 'ab12',
				action_type: 'create',
				owner_shortname: 'alice'
			}
		});
		expect(parseLiveEvent(raw)).toEqual({
			space: 'montada',
			subpath: '/c/pub/general',
			shortname: 'ab12',
			action_type: 'create',
			owner_shortname: 'alice'
		});
	});

	it('ignores acks, other types and junk', () => {
		const ack = { type: 'notification_subscription', message: { status: 'success' } };
		expect(parseLiveEvent(JSON.stringify(ack))).toBeNull();
		expect(parseLiveEvent(JSON.stringify({ type: 'connection_response', message: {} }))).toBeNull();
		expect(parseLiveEvent('not json')).toBeNull();
	});
});

describe('live.dispatch', () => {
	it('invalidates by subpath and notifies listeners', () => {
		const seen: string[] = [];
		const off = live.on((e) => seen.push(e.subpath));
		live.dispatch(ev('/c/pub/general/ab12'));
		off();
		live.dispatch(ev('/c/pub/general/ab12'));
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/general/ab12');
		expect(seen).toEqual(['/c/pub/general/ab12']);
		expect(h.load).not.toHaveBeenCalled();
	});

	it('reloads the forum once for a burst of settings/category events', async () => {
		for (let i = 0; i < 50; i++) live.dispatch(ev(i % 2 ? '/categories' : '/settings/forum'));
		await vi.advanceTimersByTimeAsync(350);
		expect(h.load).toHaveBeenCalledTimes(1);
	});

	it('forgets a changed profile and ignores other spaces', () => {
		live.dispatch(ev('/profiles/سعيد_1'));
		expect(h.forgetProfile).toHaveBeenCalledWith('سعيد_1');
		live.dispatch(ev('/c/pub', { space: 'other' }));
		expect(h.invalidate).toHaveBeenCalledTimes(1);
	});
});

class FakeWS {
	static instances: FakeWS[] = [];
	url: string;
	sent: string[] = [];
	closed = false;
	onopen: ((e?: unknown) => void) | null = null;
	onmessage: ((e: { data: unknown }) => void) | null = null;
	onclose: ((e: { code: number }) => void) | null = null;
	onerror: ((e?: unknown) => void) | null = null;
	constructor(url: string) {
		this.url = url;
		FakeWS.instances.push(this);
	}
	send(d: string) {
		this.sent.push(d);
	}
	close() {
		this.closed = true;
	}
	// server side
	open() {
		this.onopen?.({});
	}
	receive(msg: unknown) {
		this.onmessage?.({ data: JSON.stringify(msg) });
	}
	drop(code = 1006) {
		this.onclose?.({ code });
	}
}

const ACK = { type: 'notification_subscription', message: { status: 'success' } };
const FAILED = { type: 'notification_subscription', message: { status: 'failed' } };
// csdmart keeps ONE channel per user (WsConnectionManager.Subscribe drops the user's others) and
// publishes only to non-root subpath prefixes: the app listens to the user's inbox.
const SUBSCRIBE = {
	type: 'notification_subscription',
	space_name: 'montada',
	subpath: '/notifications/alice'
};
const sockets = () => FakeWS.instances;
const last = () => FakeWS.instances[FakeWS.instances.length - 1];

describe('live socket lifecycle', () => {
	beforeEach(() => {
		FakeWS.instances = [];
		vi.stubGlobal('WebSocket', FakeWS);
	});
	afterEach(() => {
		live.disconnect();
		vi.unstubAllGlobals();
	});

	it('subscribes to the signed-in user’s inbox, once per socket', () => {
		live.connect('t', 'alice');
		last().open();
		expect(last().sent.map((s) => JSON.parse(s))).toEqual([SUBSCRIBE]);
		expect(SUBSCRIBE.subpath).not.toBe('/'); // dmart never publishes to the root channel
	});

	it('a sign-in as another user reconnects and subscribes to their own inbox', () => {
		live.connect('t1', 'alice');
		last().open();
		live.connect('t2', 'سعيد_1');
		expect(sockets()).toHaveLength(2);
		expect(sockets()[0].closed).toBe(true);
		last().open();
		expect(last().sent.map((s) => JSON.parse(s))).toEqual([
			{ ...SUBSCRIBE, subpath: '/notifications/سعيد_1' }
		]);
	});

	it('covers the inbox (and below) only while the subscription is acknowledged', async () => {
		const covered = (sp: string) => live.covers(sp) && h.coverage(sp);
		live.connect('t', 'alice');
		expect(covered('/notifications/alice')).toBe(false);
		last().open();
		expect(covered('/notifications/alice')).toBe(false); // not before the ack
		last().receive(ACK);
		expect(covered('/notifications/alice')).toBe(true);
		expect(covered('/notifications/alice/n1')).toBe(true);
		expect(covered('/notifications/alicex')).toBe(false);
		expect(covered('/notifications/bob')).toBe(false);
		expect(covered('/c/pub/general')).toBe(false);
		expect(covered('/settings')).toBe(false);
		last().drop();
		expect(covered('/notifications/alice')).toBe(false);
		await vi.advanceTimersByTimeAsync(1000);
		last().open();
		last().receive(ACK);
		expect(covered('/notifications/alice')).toBe(true);
		live.disconnect();
		expect(covered('/notifications/alice')).toBe(false);
	});

	it('a refused subscription is tolerated: no coverage, no retry storm, events still parsed', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		live.connect('t', 'alice');
		last().open();
		last().receive(FAILED);
		expect(live.covers('/notifications/alice')).toBe(false);
		expect(live.status).toBe('open');
		expect(warn).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(sockets()).toHaveLength(1);
		expect(last().sent).toHaveLength(1); // not resubscribed in a loop
		expect(h.invalidate).not.toHaveBeenCalled(); // the failed ack is not an event
		warn.mockRestore();
	});

	it('connect(t) twice opens exactly one socket, on the dmart ws URL', () => {
		live.connect('t1', 'alice');
		live.connect('t1', 'alice');
		expect(sockets()).toHaveLength(1);
		expect(last().url).toBe('ws://d:8383/ws?token=t1');
		expect(live.status).toBe('connecting');
		last().open();
		expect(live.status).toBe('open');
		live.connect('t2', 'alice');
		expect(sockets()).toHaveLength(2);
		expect(sockets()[0].closed).toBe(true);
	});

	it('subscribes on open and re-subscribes on every reopen', async () => {
		live.connect('t', 'alice');
		last().open();
		expect(last().sent.map((s) => JSON.parse(s))).toEqual([SUBSCRIBE]);
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets()).toHaveLength(2);
		last().open();
		expect(last().sent.map((s) => JSON.parse(s))).toEqual([SUBSCRIBE]);
	});

	it('reconnects after 1 s, 2 s, 4 s … capped at 30 s', async () => {
		live.connect('t', 'alice');
		const expected = [1000, 2000, 4000, 8000, 16000, 30000, 30000];
		for (const [i, delay] of expected.entries()) {
			last().drop();
			expect(live.status).toBe('connecting');
			await vi.advanceTimersByTimeAsync(delay - 1);
			expect(sockets(), `attempt ${i}: not before ${delay} ms`).toHaveLength(i + 1);
			await vi.advanceTimersByTimeAsync(1);
			expect(sockets(), `attempt ${i}: at ${delay} ms`).toHaveLength(i + 2);
		}
	});

	it('spreads each retry over the second half of its step, so tabs do not reconnect together', async () => {
		vi.mocked(Math.random).mockReturnValue(0);
		live.connect('t', 'alice');
		last().drop();
		await vi.advanceTimersByTimeAsync(499);
		expect(sockets()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(sockets()).toHaveLength(2);
	});

	it('a server that accepts and immediately closes is not retried every second (M1)', async () => {
		live.connect('t', 'alice');
		last().open();
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets()).toHaveLength(2);
		last().open();
		last().drop();
		await vi.advanceTimersByTimeAsync(1999);
		expect(sockets()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(sockets()).toHaveLength(3);
	});

	it('the subscription ack resets the backoff', async () => {
		live.connect('t', 'alice');
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		last().drop();
		await vi.advanceTimersByTimeAsync(2000);
		last().open();
		last().receive(ACK);
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets()).toHaveLength(4);
	});

	it('a socket that stays open a while also resets the backoff', async () => {
		live.connect('t', 'alice');
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		last().drop();
		await vi.advanceTimersByTimeAsync(2000);
		last().open();
		await vi.advanceTimersByTimeAsync(10_000);
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sockets()).toHaveLength(4);
	});

	it('does not dispatch the subscription ack, but dispatches events', () => {
		const seen = vi.fn();
		const off = live.on(seen);
		live.connect('t', 'alice');
		last().open();
		last().receive(ACK);
		last().receive({ type: 'connection_response', message: { status: 'success' } });
		expect(seen).not.toHaveBeenCalled();
		expect(h.invalidate).not.toHaveBeenCalled();
		last().receive({
			type: 'notification_subscription',
			message: {
				title: 'updated',
				subpath: '/c/pub/general',
				space: 'montada',
				shortname: 'ab12',
				action_type: 'create',
				owner_shortname: 'bob'
			}
		});
		expect(seen).toHaveBeenCalledTimes(1);
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/general');
		off();
	});

	it('after a reconnect refreshes the inbox only: the rest is revalidated by age, not all at once', async () => {
		live.connect('t', 'alice');
		last().open();
		expect(h.invalidate).not.toHaveBeenCalled();
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		last().open();
		// the inbox is the only thing live covers, so the only thing a drop could leave stale
		expect(h.invalidate.mock.calls).toEqual([[inboxPath('alice')]]);
		// no refetch of every entry on screen, every profile, or the forum's settings
		expect(h.forgetProfile).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(h.load).not.toHaveBeenCalled();
	});

	it('tells the listeners after a reconnect, so the bell reloads what it missed', async () => {
		const seen = vi.fn();
		const off = live.on(seen);
		live.connect('t', 'alice');
		last().open();
		expect(seen).not.toHaveBeenCalled();
		last().drop();
		await vi.advanceTimersByTimeAsync(1000);
		last().open();
		expect(seen).toHaveBeenCalledWith(expect.objectContaining({ subpath: inboxPath('alice') }));
		off();
	});

	it('close code 1008 (session ended) stops retrying', async () => {
		live.connect('t', 'alice');
		last().open();
		last().drop(1008);
		expect(live.status).toBe('off');
		await vi.advanceTimersByTimeAsync(120_000);
		expect(sockets()).toHaveLength(1);
	});

	it('disconnect() clears a pending retry', async () => {
		live.connect('t', 'alice');
		last().drop();
		live.disconnect();
		expect(live.status).toBe('off');
		await vi.advanceTimersByTimeAsync(120_000);
		expect(sockets()).toHaveLength(1);
	});

	it('disconnect() closes the socket and detaches its handlers', async () => {
		live.connect('t', 'alice');
		const s = last();
		s.open();
		live.disconnect();
		expect(s.closed).toBe(true);
		expect(s.onopen).toBeNull();
		expect(s.onmessage).toBeNull();
		expect(s.onclose).toBeNull();
		expect(s.onerror).toBeNull();
		expect(live.status).toBe('off');
		await vi.advanceTimersByTimeAsync(120_000);
		expect(sockets()).toHaveLength(1);
	});

	it('disconnect() also cancels a pending forum reload', async () => {
		live.dispatch(ev('/settings/forum'));
		live.disconnect();
		await vi.advanceTimersByTimeAsync(1000);
		expect(h.load).not.toHaveBeenCalled();
	});
});
