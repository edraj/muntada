import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEARTBEAT_MS, REFOCUS_MIN_MS } from '$lib/forum/presence';
import { CLOSE_SETTLE_MS, Presence } from './presence.svelte';

vi.mock('$lib/forum/presence', async (orig) => ({
	...(await orig<typeof import('$lib/forum/presence')>()),
	startPresence: vi.fn(async () => 'updated' as const),
	touchPresence: vi.fn(async () => true),
	removePresence: vi.fn(async () => {}),
	removePresenceOnUnload: vi.fn()
}));

vi.mock('$lib/forum/profiles', () => ({
	forgetProfile: vi.fn(),
	getProfile: vi.fn(async () => ({ show_online: false }))
}));

vi.mock('$lib/state/cache.svelte', () => ({ refetchNow: vi.fn() }));

import { getProfile } from '$lib/forum/profiles';
import {
	removePresence,
	removePresenceOnUnload,
	startPresence,
	touchPresence
} from '$lib/forum/presence';
import { refetchNow } from '$lib/state/cache.svelte';

let visibility = 'visible';
const on = { user: 'a', enabled: true, shown: true };
const flush = () => vi.advanceTimersByTimeAsync(0);
const setVisibility = (v: string) => {
	visibility = v;
	document.dispatchEvent(new Event('visibilitychange'));
};
const KEY = 'montada:presence:a';
const pageHide = () => window.dispatchEvent(new Event('pagehide'));
/** Another tab of this browser closes: its pagehide writes the marker, this tab hears of it. */
const otherTabCloses = (key = KEY) => {
	const newValue = `closed:${Date.now()}`;
	localStorage.setItem(key, newValue);
	window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
};

let p: Presence;
beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
	localStorage.clear();
	visibility = 'visible';
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
	vi.mocked(startPresence).mockClear().mockResolvedValue('updated');
	vi.mocked(getProfile)
		.mockReset()
		.mockResolvedValue({ show_online: false } as never);
	vi.mocked(touchPresence).mockClear().mockResolvedValue(true);
	vi.mocked(removePresence).mockClear().mockResolvedValue();
	vi.mocked(removePresenceOnUnload).mockClear();
	vi.mocked(refetchNow).mockClear();
	p = new Presence();
});
afterEach(() => {
	p.stop();
	delete (document as { visibilityState?: unknown }).visibilityState;
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('presence controller', () => {
	it('starts once for repeated identical syncs', async () => {
		p.sync(on);
		p.sync(on);
		await flush();
		p.sync(on);
		expect(startPresence).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledWith('a');
	});

	it('touches after the heartbeat when visible, not when hidden', async () => {
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('skips the touch when another tab wrote recently', async () => {
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1000);
		localStorage.setItem('montada:presence:a', String(Date.now())); // another tab's write
		await vi.advanceTimersByTimeAsync(1000);
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('touches on refocus after a long absence only', async () => {
		p.sync(on);
		await flush();
		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(30_000);
		setVisibility('visible');
		expect(touchPresence).not.toHaveBeenCalled();
		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(40_000);
		setVisibility('visible');
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('stops for good when the record is gone', async () => {
		vi.mocked(touchPresence).mockResolvedValue(false);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(1);
		p.sync(on); // the layout effect re-runs on every forum reload
		p.sync({ ...on });
		await flush();
		expect(startPresence).toHaveBeenCalledTimes(1);
	});

	it('restarts when the record is gone but the member is still shown', async () => {
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(startPresence).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(2);
	});

	it('reads the profile again REFOCUS_MIN_MS after a failed fresh read, then restarts', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile)
			.mockRejectedValueOnce(new Error('net'))
			.mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(warn).toHaveBeenCalledWith('montada: presence', expect.any(Error));
		p.sync(on); // still gone: a sync does not restart it
		expect(startPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS - 1);
		expect(getProfile).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(getProfile).toHaveBeenCalledTimes(2);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('reads the profile again on the next visible moment when that comes first', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile)
			.mockRejectedValueOnce(new Error('net'))
			.mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		setVisibility('hidden');
		await vi.advanceTimersByTimeAsync(10_000);
		setVisibility('visible');
		await flush();
		expect(getProfile).toHaveBeenCalledTimes(2);
		expect(startPresence).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).toHaveBeenCalledTimes(2); // the timer went with it
	});

	it('leaves the re-read to the next visible moment while hidden', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile)
			.mockRejectedValueOnce(new Error('net'))
			.mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS * 3);
		expect(getProfile).toHaveBeenCalledTimes(1);
		setVisibility('visible');
		await flush();
		expect(getProfile).toHaveBeenCalledTimes(2);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('keeps reading the profile again while the reads fail', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile)
			.mockRejectedValueOnce(new Error('net'))
			.mockRejectedValueOnce(new Error('net'))
			.mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).toHaveBeenCalledTimes(2);
		expect(warn).toHaveBeenCalledTimes(2);
		expect(startPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).toHaveBeenCalledTimes(3);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it.each([
		['hidden', { show_online: false }],
		['missing', null]
	])('stays gone, reading no more, when the fresh profile is %s', async (_, profile) => {
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile).mockResolvedValue(profile as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
		setVisibility('hidden');
		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS * 3);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(1);
	});

	it.each([
		['stop', (p: Presence) => p.stop()],
		['halt', (p: Presence) => p.halt('a')],
		['a hide', (p: Presence) => p.sync({ user: 'a', enabled: true, shown: false })],
		['a disable', (p: Presence) => p.sync({ user: 'a', enabled: false, shown: true })]
	])('drops a pending re-read on %s', async (_, end) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const add = vi.spyOn(document, 'addEventListener');
		const remove = vi.spyOn(document, 'removeEventListener');
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(getProfile)
			.mockRejectedValueOnce(new Error('net'))
			.mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		add.mockClear();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		const handler = add.mock.calls.find(([t]) => t === 'visibilitychange')?.[1];
		expect(handler).toBeTypeOf('function'); // armed by the failed read
		expect(vi.getTimerCount()).toBe(1); // the re-read timer
		remove.mockClear();
		end(p);
		expect(remove).toHaveBeenCalledWith('visibilitychange', handler);
		expect(vi.getTimerCount()).toBe(0);
		setVisibility('hidden');
		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS * 2);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(1);
	});

	it('starts again for a gone user once they hide and show themself', async () => {
		vi.mocked(touchPresence).mockResolvedValue(false);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		p.sync({ user: 'a', enabled: false, shown: true });
		p.sync(on);
		expect(startPresence).toHaveBeenCalledTimes(1); // toggling the feature does not revive it
		p.sync({ user: 'a', enabled: true, shown: false });
		p.sync(on);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('never retries a rejected start on a sync: only after a fresh profile read', async () => {
		visibility = 'hidden'; // so the retry timer stays out of it
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		expect(warn).toHaveBeenCalledWith('montada: presence', expect.any(Error));
		p.sync(on);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).not.toHaveBeenCalled(); // hidden: the timer does not read
		visibility = 'visible';
		p.sync(on); // its want may be stale: no start from it
		await flush();
		expect(startPresence).toHaveBeenCalledTimes(1);
		setVisibility('visible');
		await flush();
		expect(getProfile).toHaveBeenCalledWith('a');
		expect(startPresence).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('retries a rejected start after a fresh read, REFOCUS_MIN_MS later while visible', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS - 1);
		expect(getProfile).not.toHaveBeenCalled();
		expect(startPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('creates nothing when the member hid themself during the back-off', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		p.sync(on); // the profile read on page load said shown
		await flush();
		vi.mocked(getProfile).mockResolvedValue({ show_online: false } as never); // hidden elsewhere
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(1);
		p.sync(on); // this tab's stale want
		setVisibility('hidden');
		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS * 3);
		expect(startPresence).toHaveBeenCalledTimes(1);
		expect(getProfile).toHaveBeenCalledTimes(1);
	});

	it('keeps the back-off: a refocus inside REFOCUS_MIN_MS does not retry a rejected start', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		setVisibility('hidden');
		await vi.advanceTimersByTimeAsync(10_000);
		setVisibility('visible');
		await flush();
		expect(getProfile).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS - 10_000);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('reads again when the read after a rejected start fails too', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile)
			.mockRejectedValueOnce(new Error('net'))
			.mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		expect(getProfile).toHaveBeenCalledTimes(2);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('arms a new retry when the retry fails too, and none once it starts', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence)
			.mockRejectedValueOnce(new Error('net'))
			.mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS * 2);
		expect(startPresence).toHaveBeenCalledTimes(3);
		expect(getProfile).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS * 3);
		expect(startPresence).toHaveBeenCalledTimes(3);
	});

	it('drops the retry timer on stop', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		expect(vi.getTimerCount()).toBe(1);
		p.stop();
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		setVisibility('visible');
		expect(getProfile).not.toHaveBeenCalled();
		expect(startPresence).toHaveBeenCalledTimes(1);
	});

	it('retries a rejected start on a refocus after REFOCUS_MIN_MS, after a fresh read', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(REFOCUS_MIN_MS);
		setVisibility('visible');
		await flush();
		expect(getProfile).toHaveBeenCalledTimes(1);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('halt keeps a user from restarting until the user changes', async () => {
		p.sync(on);
		await flush();
		p.halt('a');
		p.sync(on);
		expect(startPresence).toHaveBeenCalledTimes(1);
		p.sync({ user: null, enabled: true, shown: null });
		p.sync(on);
		expect(startPresence).toHaveBeenCalledTimes(2);
	});

	it('re-reads the online list once its start succeeded', async () => {
		let done!: (how: 'updated') => void;
		vi.mocked(startPresence).mockImplementationOnce(() => new Promise((r) => (done = r)));
		p.sync(on);
		await flush();
		expect(refetchNow).not.toHaveBeenCalled(); // not before the write landed
		done('updated');
		await flush();
		expect(refetchNow).toHaveBeenCalledTimes(1);
		expect(refetchNow).toHaveBeenCalledWith('online');
	});

	it('does not re-read the online list after a failed or discarded start', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		p.sync(on);
		await flush();
		p.stop();
		p.sync({ user: 'b', enabled: true, shown: true });
		p.stop();
		await flush();
		expect(refetchNow).not.toHaveBeenCalled();
	});

	it('re-reads the online list once the removal completed', async () => {
		let done!: () => void;
		vi.mocked(removePresence).mockImplementationOnce(() => new Promise<void>((r) => (done = r)));
		p.sync({ user: 'a', enabled: true, shown: false });
		await flush();
		expect(refetchNow).not.toHaveBeenCalled();
		done();
		await flush();
		expect(refetchNow).toHaveBeenCalledTimes(1);
		expect(refetchNow).toHaveBeenCalledWith('online');
	});

	it('does not re-read the online list when the removal failed', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(removePresence).mockRejectedValueOnce(new Error('net'));
		p.sync({ user: 'a', enabled: true, shown: false });
		await flush();
		expect(refetchNow).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith('montada: presence', expect.any(Error));
	});

	it('removes the record once when the member hides themself', () => {
		p.sync({ user: 'a', enabled: true, shown: false });
		p.sync({ user: 'a', enabled: true, shown: false });
		expect(removePresence).toHaveBeenCalledTimes(1);
		expect(removePresence).toHaveBeenCalledWith('a');
		expect(startPresence).not.toHaveBeenCalled();
	});

	it('stops without removing when disabled or signed out', async () => {
		p.sync(on);
		await flush();
		p.sync({ user: 'a', enabled: false, shown: true });
		p.sync({ user: null, enabled: true, shown: true });
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
		expect(removePresence).not.toHaveBeenCalled();
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('never removes or starts while the profile is not loaded', async () => {
		p.sync({ user: 'a', enabled: true, shown: null });
		await flush();
		expect(removePresence).not.toHaveBeenCalled();
		expect(startPresence).not.toHaveBeenCalled();
	});

	it('stops the previous user before starting another', async () => {
		p.sync(on);
		await flush();
		p.sync({ user: 'b', enabled: true, shown: true });
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		expect(touchPresence).toHaveBeenCalledWith('b');
	});

	it('ignores a start that lands after stop', async () => {
		p.sync(on);
		p.stop();
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('removes the interval and listener on stop', async () => {
		const add = vi.spyOn(document, 'addEventListener');
		const remove = vi.spyOn(document, 'removeEventListener');
		p.sync(on);
		await flush();
		const handler = add.mock.calls.find(([t]) => t === 'visibilitychange')?.[1];
		expect(handler).toBeTypeOf('function');
		remove.mockClear();
		p.stop();
		expect(remove).toHaveBeenCalledWith('visibilitychange', handler);
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		setVisibility('visible');
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('warns and keeps running when a touch throws', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(touchPresence).mockRejectedValueOnce(new Error('net'));
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith('montada: presence', expect.any(Error));
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		expect(touchPresence).toHaveBeenCalledTimes(2);
		warn.mockRestore();
	});
});

describe('presence controller: closing a tab', () => {
	it('deletes the record and marks the close on pagehide while running', async () => {
		p.sync(on);
		await flush();
		pageHide();
		expect(removePresenceOnUnload).toHaveBeenCalledTimes(1);
		expect(removePresenceOnUnload).toHaveBeenCalledWith('a');
		expect(localStorage.getItem(KEY)).toBe(`closed:${Date.now()}`);
	});

	it.each([
		['updated', true],
		['created', true],
		['updated', false],
		['created', false]
	] as const)(
		'deletes on pagehide during its start and drops its late answer (%s); restored, reads the profile first (shown: %s)',
		async (how, shown) => {
			let done!: (how: 'updated' | 'created') => void;
			vi.mocked(startPresence).mockImplementationOnce(() => new Promise((r) => (done = r)));
			vi.mocked(getProfile).mockResolvedValue({ show_online: shown } as never);
			p.sync(on);
			setVisibility('hidden');
			pageHide();
			expect(removePresenceOnUnload).toHaveBeenCalledWith('a');
			const marker = `closed:${Date.now()}`;
			done(how); // its answer comes in after the close
			await flush();
			expect(localStorage.getItem(KEY)).toBe(marker); // the close is not written over
			expect(refetchNow).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
			expect(startPresence).toHaveBeenCalledTimes(1);
			expect(touchPresence).not.toHaveBeenCalled();
			expect(getProfile).not.toHaveBeenCalled(); // nothing at all while hidden
			p.sync(on); // a stale want starts nothing either
			expect(startPresence).toHaveBeenCalledTimes(1);
			setVisibility('visible'); // restored from the back/forward cache
			await flush();
			expect(getProfile).toHaveBeenCalledTimes(1); // the member may have hidden themself meanwhile
			expect(startPresence).toHaveBeenCalledTimes(shown ? 2 : 1);
			expect(localStorage.getItem(KEY)).toBe(shown ? String(Date.now()) : marker);
		}
	);

	it('does nothing on pagehide before any start, or after a failed one', async () => {
		pageHide();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.mocked(startPresence).mockRejectedValueOnce(new Error('net'));
		p.sync(on);
		await flush();
		pageHide();
		expect(removePresenceOnUnload).not.toHaveBeenCalled();
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it.each([
		['hidden', { user: 'a', enabled: true, shown: false }],
		['disabled', { user: 'a', enabled: false, shown: true }],
		['signed out', { user: null, enabled: true, shown: null }]
	])('does nothing on pagehide once %s', async (_, want) => {
		p.sync(on);
		await flush();
		p.sync(want);
		pageHide();
		expect(removePresenceOnUnload).not.toHaveBeenCalled();
		expect(localStorage.getItem(KEY)).not.toMatch(/^closed:/);
	});

	it('does nothing on pagehide once gone', async () => {
		vi.mocked(touchPresence).mockResolvedValue(false);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
		pageHide();
		expect(removePresenceOnUnload).not.toHaveBeenCalled();
	});

	it('confirms the record once, CLOSE_SETTLE_MS after a start that follows a recent close', async () => {
		localStorage.setItem(KEY, `closed:${Date.now() - 5_000}`); // this tab just reloaded
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
		expect(touchPresence).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		expect(touchPresence).toHaveBeenCalledWith('a');
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - CLOSE_SETTLE_MS - 1);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('restarts when the confirm finds the record deleted and the member still shown', async () => {
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		vi.mocked(touchPresence).mockResolvedValueOnce(false); // the old page's delete landed last
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(getProfile).toHaveBeenCalledWith('a');
		expect(startPresence).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 2);
		expect(touchPresence).toHaveBeenCalledTimes(1); // the first start used the marker up
	});

	it('stays gone when the confirm finds the record deleted and the member now hidden', async () => {
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(getProfile).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
		expect(startPresence).toHaveBeenCalledTimes(1);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('skips the confirm when the start had to create the record (the delete had landed)', async () => {
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		vi.mocked(startPresence).mockResolvedValueOnce('created');
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1);
		expect(touchPresence).not.toHaveBeenCalled();
		expect(localStorage.getItem(KEY)).toBe(String(Date.parse('2026-01-01T00:00:00Z')));
	});

	it.each([
		['after a reload', `closed:${Date.parse('2026-01-01T00:00:00Z') - 2_000}`],
		['with no close before', null]
	])(
		'confirms after a creating start when another tab closed while it was in flight (%s)',
		async (_, before) => {
			if (before !== null) localStorage.setItem(KEY, before);
			let done!: (how: 'updated' | 'created') => void;
			vi.mocked(startPresence).mockImplementationOnce(() => new Promise((r) => (done = r)));
			p.sync(on);
			await vi.advanceTimersByTimeAsync(500);
			otherTabCloses(); // while starting: its delete may land after this start's create
			done('created');
			await flush();
			await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
			expect(touchPresence).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			expect(touchPresence).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 3);
			expect(touchPresence).toHaveBeenCalledTimes(1);
		}
	);

	it('confirms nothing after a creating start when another tab only wrote meanwhile', async () => {
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		let done!: (how: 'updated' | 'created') => void;
		vi.mocked(startPresence).mockImplementationOnce(() => new Promise((r) => (done = r)));
		p.sync(on);
		await vi.advanceTimersByTimeAsync(500);
		localStorage.setItem(KEY, String(Date.now())); // another tab's write: no close to confirm
		done('created');
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1_000);
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('collapses a pending start confirm and a storage confirm into one touch', async () => {
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(1_000);
		otherTabCloses(); // a second close moves the confirm to CLOSE_SETTLE_MS after it
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
		expect(touchPresence).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 3);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it.each([
		['no marker', null],
		['a write time', String(Date.parse('2026-01-01T00:00:00Z') - 1_000)],
		['an old close', `closed:${Date.parse('2026-01-01T00:00:00Z') - 10_000}`]
	])('adds no touch after a start that follows %s', async (_, value) => {
		if (value !== null) localStorage.setItem(KEY, value);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1);
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('confirms CLOSE_SETTLE_MS after another tab closes, while running and visible', async () => {
		p.sync(on);
		await flush();
		otherTabCloses();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
		expect(touchPresence).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem(KEY)).toBe(String(Date.now()));
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('restarts when another tab’s close deleted the record and the member is still shown', async () => {
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(startPresence).mockResolvedValueOnce('created'); // the restart finds no record
		otherTabCloses();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(getProfile).toHaveBeenCalledWith('a');
		expect(startPresence).toHaveBeenCalledTimes(2);
		// it created the record, so the delete had landed: no second confirm
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 3);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem(KEY)).toMatch(/^\d+$/);
	});

	it('leaves another tab’s close to its next visible tick while hidden, then confirms', async () => {
		p.sync(on);
		await flush();
		visibility = 'hidden';
		otherTabCloses();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 2);
		expect(touchPresence).not.toHaveBeenCalled();
		setVisibility('visible'); // inside REFOCUS_MIN_MS of the start: the marker counts as no write
		expect(touchPresence).toHaveBeenCalledTimes(1);
		await flush();
		// that touch may have landed before the closing tab's delete: confirm once more
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(touchPresence).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 3);
		expect(touchPresence).toHaveBeenCalledTimes(2);
	});

	it('ignores storage events that are not a close of this member', async () => {
		p.sync(on);
		await flush();
		otherTabCloses('montada:presence:b');
		window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: String(Date.now()) }));
		window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('touches on the heartbeat when another tab closed since the last write', async () => {
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1000);
		localStorage.setItem(KEY, `closed:${Date.now()}`); // no event: a hidden tab or a missed one
		await vi.advanceTimersByTimeAsync(1000);
		expect(touchPresence).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(touchPresence).toHaveBeenCalledTimes(2); // and confirms once after it
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - CLOSE_SETTLE_MS - 1);
		expect(touchPresence).toHaveBeenCalledTimes(2);
	});

	it('comes back online when restored from the back/forward cache', async () => {
		vi.mocked(getProfile).mockResolvedValue({ show_online: true } as never);
		p.sync(on);
		await flush();
		setVisibility('hidden');
		pageHide(); // into the back/forward cache: the record is deleted, the state kept
		expect(removePresenceOnUnload).toHaveBeenCalledTimes(1);
		vi.mocked(touchPresence).mockResolvedValueOnce(false);
		vi.mocked(startPresence).mockResolvedValueOnce('created');
		setVisibility('visible'); // restored
		await flush();
		expect(touchPresence).toHaveBeenCalledTimes(1);
		expect(getProfile).toHaveBeenCalledWith('a');
		expect(startPresence).toHaveBeenCalledTimes(2);
		expect(localStorage.getItem(KEY)).toBe(String(Date.now()));
		// the restart created the record (its own delete had landed): no confirm after it
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 3);
		expect(touchPresence).toHaveBeenCalledTimes(1);
	});

	it('removes the pagehide and storage listeners and drops the confirm on stop', async () => {
		const add = vi.spyOn(window, 'addEventListener');
		const remove = vi.spyOn(window, 'removeEventListener');
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		p.sync(on);
		await flush();
		const onPageHide = add.mock.calls.find(([t]) => t === 'pagehide')?.[1];
		const onStorage = add.mock.calls.find(([t]) => t === 'storage')?.[1];
		expect(onPageHide).toBeTypeOf('function');
		expect(onStorage).toBeTypeOf('function');
		expect(vi.getTimerCount()).toBe(2); // the heartbeat and the pending confirm
		remove.mockClear();
		p.stop();
		expect(remove).toHaveBeenCalledWith('pagehide', onPageHide);
		expect(remove).toHaveBeenCalledWith('storage', onStorage);
		expect(vi.getTimerCount()).toBe(0);
		pageHide();
		otherTabCloses();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS * 2);
		expect(removePresenceOnUnload).not.toHaveBeenCalled();
		expect(touchPresence).not.toHaveBeenCalled();
	});

	it('drops a pending confirm when the member hides themself during the wait', async () => {
		localStorage.setItem(KEY, `closed:${Date.now()}`);
		p.sync(on);
		await flush();
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS - 1);
		p.sync({ user: 'a', enabled: true, shown: false });
		await vi.advanceTimersByTimeAsync(CLOSE_SETTLE_MS);
		expect(touchPresence).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});
});
