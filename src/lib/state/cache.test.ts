import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	cached,
	invalidate,
	invalidateAll,
	invalidateEveryTab,
	TABS_CHANNEL,
	isCached,
	needsFetch,
	onRefocus,
	outdated,
	refetchNow,
	revalidateOld,
	setLiveCoverage
} from './cache.svelte';

afterEach(() => {
	setLiveCoverage(() => false);
	vi.useRealTimers();
});

describe('cached', () => {
	it('two cached() calls with the same key share one fetch', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 42);
		const a = cached('dedupe', ['/x'], f);
		const b = cached('dedupe', ['/x'], f);
		expect(b).toBe(a);
		await vi.advanceTimersByTimeAsync(0);
		expect(a.data).toBe(42);
		expect(a.loading).toBe(false);
		expect(f).toHaveBeenCalledTimes(1);
	});

	it('starts loading and keeps old data when a refresh fails', async () => {
		vi.useFakeTimers();
		let n = 0;
		const f = vi.fn(async () => {
			n++;
			if (n === 2) throw new Error('boom');
			return n;
		});
		const e = cached('swr', ['/swr'], f);
		expect(e.loading).toBe(true);
		await vi.advanceTimersByTimeAsync(0);
		expect(e.data).toBe(1);
		await e.refresh();
		expect(e.data).toBe(1);
		expect(e.error?.message).toBe('boom');
		await e.refresh();
		expect(e.data).toBe(3);
		expect(e.error).toBeNull();
	});
});

describe('isCached', () => {
	it('is true once cached() created the key, and never fetches', async () => {
		const f = vi.fn(async () => 1);
		expect(isCached('peek-me')).toBe(false);
		expect(f).not.toHaveBeenCalled();
		cached('peek-me', ['/peek'], f);
		expect(isCached('peek-me')).toBe(true);
	});
});

describe('needsFetch / refetchNow (batched refreshes)', () => {
	it('needsFetch: no entry, or one that is old, stale, failed past its retry pace or due a scheduled refetch', async () => {
		vi.useFakeTimers();
		expect(needsFetch('nf-none')).toBe(true);

		const f = vi.fn(async () => 1);
		const e = cached('nf-age', ['/nf/a'], f, { maxAgeMs: 60_000 });
		expect(needsFetch('nf-age')).toBe(false); // its first fetch is in flight
		await vi.advanceTimersByTimeAsync(0);
		expect(needsFetch('nf-age')).toBe(false); // fresh
		await vi.advanceTimersByTimeAsync(61_000);
		expect(needsFetch('nf-age')).toBe(true); // older than its max age
		void e;

		cached('nf-stale', ['/nf/s'], f);
		await vi.advanceTimersByTimeAsync(10_001); // past the 10 s grace: no longer in use
		invalidate('/nf/s'); // only marked stale
		expect(needsFetch('nf-stale')).toBe(true);

		const g = vi.fn(async () => {
			throw new Error('down');
		});
		cached('nf-failed', ['/nf/f'], g);
		await vi.advanceTimersByTimeAsync(0);
		expect(needsFetch('nf-failed')).toBe(false); // failed just now: the 5 s retry pace
		await vi.advanceTimersByTimeAsync(5_000);
		expect(needsFetch('nf-failed')).toBe(true);

		const h = vi.fn(async () => 1);
		const used = cached('nf-scheduled', ['/nf/x'], h);
		await vi.advanceTimersByTimeAsync(0);
		void used.data; // on screen
		invalidate('/nf/x'); // a refetch is scheduled 300 ms out
		expect(needsFetch('nf-scheduled')).toBe(true);
	});

	it('refetchNow fetches at once and drops a refetch already scheduled (one fetch, not two)', async () => {
		vi.useFakeTimers();
		let n = 0;
		const f = vi.fn(async () => ++n);
		const e = cached('rn-entry', ['/rn/a'], f);
		await vi.advanceTimersByTimeAsync(31_000);
		void e.data; // on screen and older than 30 s
		revalidateOld(); // schedules a refetch 300 ms out
		refetchNow('rn-entry');
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
		expect(e.data).toBe(2);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(f).toHaveBeenCalledTimes(2); // the scheduled one was dropped
		expect(needsFetch('rn-entry')).toBe(false);

		refetchNow('rn-unknown'); // no entry: nothing happens
		expect(isCached('rn-unknown')).toBe(false);
	});

	it('refetchNow leaves a fetch in flight alone', async () => {
		vi.useFakeTimers();
		let release!: () => void;
		const f = vi.fn(
			() =>
				new Promise<number>((r) => {
					release = () => r(1);
				})
		);
		cached('rn-busy', ['/rn/b'], f);
		await vi.advanceTimersByTimeAsync(0);
		refetchNow('rn-busy');
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(1);
		release();
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(1);
	});
});

describe('invalidate', () => {
	it('refetches entries whose tag is a prefix of, or prefixed by, the subpath', async () => {
		vi.useFakeTimers();
		const thread = vi.fn(async () => 't');
		const category = vi.fn(async () => 'c');
		const members = vi.fn(async () => 'm');
		const sibling = vi.fn(async () => 's');
		cached('inv-thread', ['/c/pub/general/ab12'], thread);
		cached('inv-cat', ['/c/pub/general'], category);
		cached('inv-mem', ['/c/mem'], members);
		cached('inv-sibling', ['/c/pub/generalities'], sibling);
		await vi.advanceTimersByTimeAsync(0);

		invalidate('/c/pub/general/ab12');
		await vi.advanceTimersByTimeAsync(350);

		expect(thread).toHaveBeenCalledTimes(2);
		expect(category).toHaveBeenCalledTimes(2);
		expect(members).toHaveBeenCalledTimes(1);
		expect(sibling).toHaveBeenCalledTimes(1);
	});

	it('an event on a parent refreshes entries tagged below it', async () => {
		vi.useFakeTimers();
		const deep = vi.fn(async () => 1);
		cached('inv-deep', ['/c/pub/news/x1/r9'], deep);
		await vi.advanceTimersByTimeAsync(0);
		invalidate('c/pub/news'); // dmart may omit the leading slash
		await vi.advanceTimersByTimeAsync(350);
		expect(deep).toHaveBeenCalledTimes(2);
	});

	it('200 invalidations within 300 ms cause exactly one refetch per key', async () => {
		vi.useFakeTimers();
		const a = vi.fn(async () => 'a');
		const b = vi.fn(async () => 'b');
		cached('storm-a', ['/c/pub/general'], a);
		cached('storm-b', ['/c/pub/general/x1'], b);
		await vi.advanceTimersByTimeAsync(0);
		expect(a).toHaveBeenCalledTimes(1);
		expect(b).toHaveBeenCalledTimes(1);

		for (let i = 0; i < 200; i++) {
			invalidate(i % 2 ? '/c/pub/general/x1' : '/c/pub/general/x1/r' + i);
			await vi.advanceTimersByTimeAsync(1);
		}
		await vi.advanceTimersByTimeAsync(400);

		expect(a).toHaveBeenCalledTimes(2);
		expect(b).toHaveBeenCalledTimes(2);
	});

	it('invalidateAll refreshes everything still in use', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		cached('all-1', ['/anything'], f);
		await vi.advanceTimersByTimeAsync(0);
		invalidateAll();
		await vi.advanceTimersByTimeAsync(350);
		expect(f).toHaveBeenCalledTimes(2);
	});
});

describe("invalidate: onInvalidate 'mark' (later pages of a list)", () => {
	it('only marks the entry stale, even on screen; it refetches when cached() asks again', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		const e = cached('mark-page', ['/mk/a'], f, { onInvalidate: 'mark' });
		await vi.advanceTimersByTimeAsync(0);
		void e.data; // on screen
		invalidate('/mk/a/t1');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(f).toHaveBeenCalledTimes(1);
		expect(needsFetch('mark-page')).toBe(true);

		cached('mark-page', ['/mk/a'], f, { onInvalidate: 'mark' }); // Load more, coming back
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
		expect(needsFetch('mark-page')).toBe(false);
	});

	it('stays stale when the invalidation comes during its fetch (the answer may predate it)', async () => {
		vi.useFakeTimers();
		let release!: (n: number) => void;
		const f = vi.fn(() => new Promise<number>((r) => (release = r)));
		const e = cached('mark-busy', ['/mk/b'], f, { onInvalidate: 'mark' });
		await vi.advanceTimersByTimeAsync(0);
		void e.data;
		invalidate('/mk/b');
		release(1);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(e.data).toBe(1);
		expect(f).toHaveBeenCalledTimes(1);
		expect(needsFetch('mark-busy')).toBe(true);
	});

	it('leaves the other entries of the same tag refetching (the first page stays live)', async () => {
		vi.useFakeTimers();
		const first = vi.fn(async () => 'p1');
		const later = vi.fn(async () => 'p2');
		const a = cached('mark-first', ['/mk/c'], first);
		const b = cached('mark-later', ['/mk/c'], later, { onInvalidate: 'mark' });
		await vi.advanceTimersByTimeAsync(0);
		void a.data;
		void b.data;
		invalidate('/mk/c');
		await vi.advanceTimersByTimeAsync(350);
		expect(first).toHaveBeenCalledTimes(2);
		expect(later).toHaveBeenCalledTimes(1);
	});
});

describe('invalidate: minIntervalMs (counts)', () => {
	/** Advances `ms` while the entry stays on screen (read every second, as a mounted view would). */
	async function onScreen(e: { data: unknown }, ms: number) {
		for (let t = 0; t < ms; t += 1_000) {
			void e.data;
			await vi.advanceTimersByTimeAsync(Math.min(1_000, ms - t));
		}
		void e.data;
	}

	it('collapses invalidations inside the interval into one refetch at its end', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		const opts = { maxAgeMs: 180_000, minIntervalMs: 60_000 };
		const e = cached('min-counts', ['/mi/a'], f, opts);
		await vi.advanceTimersByTimeAsync(0); // fetched at 0 s
		for (let i = 0; i < 30; i++) {
			invalidate(`/mi/a/t${i}`);
			await onScreen(e, 1_000);
		}
		expect(f).toHaveBeenCalledTimes(1); // 30 s in: none yet
		await onScreen(e, 29_000);
		expect(f).toHaveBeenCalledTimes(1);
		await onScreen(e, 1_500); // the interval ends: one refetch
		expect(f).toHaveBeenCalledTimes(2);
		await onScreen(e, 90_000); // nothing more without an invalidation
		expect(f).toHaveBeenCalledTimes(2);

		invalidate('/mi/a'); // the interval is long past: the usual 300 ms window
		await onScreen(e, 1_000);
		expect(f).toHaveBeenCalledTimes(3);
	});

	it('an entry gone from the screen by the end of the interval is only marked stale', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		const e = cached('min-gone', ['/mi/g'], f, { minIntervalMs: 60_000 });
		await vi.advanceTimersByTimeAsync(0);
		await onScreen(e, 5_000);
		invalidate('/mi/g');
		await vi.advanceTimersByTimeAsync(60_000); // not read since: off screen
		expect(f).toHaveBeenCalledTimes(1);
		expect(needsFetch('min-gone')).toBe(true);
	});

	it('refetches on cached() as before (age, stale, a retry): the interval is for invalidations', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		cached('min-age', ['/mi/b'], f, { minIntervalMs: 60_000 });
		await vi.advanceTimersByTimeAsync(31_000);
		cached('min-age', ['/mi/b'], f, { minIntervalMs: 60_000 }); // older than 30 s
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
	});
});

describe('identity change (sign-in, sign-out, expiry)', () => {
	it('clears data first, so a failed refetch never shows the previous user’s data', async () => {
		vi.useFakeTimers();
		let fail = false;
		const f = vi.fn(async () => {
			if (fail) throw new Error('forbidden');
			return 'members-only';
		});
		const e = cached('identity-clear', ['/c/mem/x'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(e.data).toBe('members-only');

		fail = true;
		invalidateAll();
		expect(e.data).toBeUndefined();
		expect(e.loading).toBe(true);
		await vi.advanceTimersByTimeAsync(0);

		expect(f).toHaveBeenCalledTimes(2);
		expect(e.data).toBeUndefined();
		expect(e.error?.message).toBe('forbidden');
		expect(cached('identity-clear', ['/c/mem/x'], f).data).toBeUndefined();
	});

	it('a fetch in flight across the change never lands the old identity’s result', async () => {
		vi.useFakeTimers();
		let releaseOld!: (v: string) => void;
		const f = vi
			.fn<() => Promise<string>>()
			.mockImplementationOnce(() => new Promise((r) => (releaseOld = r)))
			.mockImplementation(async () => {
				throw new Error('forbidden');
			});
		const e = cached('identity-race', ['/x'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(1);

		invalidateAll();
		releaseOld('old');
		await vi.advanceTimersByTimeAsync(0);

		expect(f).toHaveBeenCalledTimes(2);
		expect(e.data).toBeUndefined();
		expect(e.error?.message).toBe('forbidden');
	});
});

// B-I3: live events reach only what the socket covers (signed-in users' own inbox; nothing for
// anonymous visitors or a socket that cannot connect). Everything else is revalidated by age.
describe('revalidation by age (no live coverage)', () => {
	const covers = (prefix: string) => (sp: string) => sp === prefix || sp.startsWith(prefix + '/');

	it('refetches a hit older than 30 s on reuse, not a younger one', async () => {
		vi.useFakeTimers();
		let n = 0;
		const f = vi.fn(async () => ++n);
		const e = cached('age-reuse', ['/c/pub/general'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(e.data).toBe(1);

		await vi.advanceTimersByTimeAsync(29_000);
		cached('age-reuse', ['/c/pub/general'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1_000);
		const again = cached('age-reuse', ['/c/pub/general'], f);
		expect(again.data).toBe(1); // stale-while-revalidate: the old data shows meanwhile
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
		expect(again.data).toBe(2);

		// fresh again: the next reuse does not refetch
		cached('age-reuse', ['/c/pub/general'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('an entry with its own max age (rail counts) refetches by age only after it', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		cached('age-long', ['/c/pub/y'], f, { maxAgeMs: 180_000 });
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(120_000);
		cached('age-long', ['/c/pub/y'], f, { maxAgeMs: 180_000 });
		revalidateOld();
		await vi.advanceTimersByTimeAsync(400);
		expect(f).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(61_000);
		cached('age-long', ['/c/pub/y'], f, { maxAgeMs: 180_000 });
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
		expect(outdated(Date.now() - 100_000, ['/x'], Date.now(), 180_000)).toBe(false);
		expect(outdated(Date.now() - 200_000, ['/x'], Date.now(), 180_000)).toBe(true);
	});

	it('several reuses in one tick start one refetch', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		cached('age-burst', ['/c/pub/x'], f);
		await vi.advanceTimersByTimeAsync(31_000);
		for (let i = 0; i < 5; i++) cached('age-burst', ['/c/pub/x'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('does not refetch by age what live updates cover', async () => {
		vi.useFakeTimers();
		setLiveCoverage(covers('/notifications/alice'));
		const inbox = vi.fn(async () => 'i');
		const mixed = vi.fn(async () => 'm');
		cached('age-live', ['/notifications/alice'], inbox);
		cached('age-mixed', ['/notifications/alice', '/c/pub'], mixed);
		await vi.advanceTimersByTimeAsync(120_000);
		cached('age-live', ['/notifications/alice'], inbox);
		cached('age-mixed', ['/notifications/alice', '/c/pub'], mixed);
		await vi.advanceTimersByTimeAsync(0);
		expect(inbox).toHaveBeenCalledTimes(1);
		expect(mixed).toHaveBeenCalledTimes(2); // one tag live does not cover is enough
	});

	it('refetches by age again once the live socket stops covering it', async () => {
		vi.useFakeTimers();
		setLiveCoverage(covers('/c/pub'));
		const f = vi.fn(async () => 1);
		cached('age-drop', ['/c/pub/general'], f);
		await vi.advanceTimersByTimeAsync(60_000);
		cached('age-drop', ['/c/pub/general'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(1);
		setLiveCoverage(() => false); // socket closed
		cached('age-drop', ['/c/pub/general'], f);
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('a failed entry keeps the 5 s retry pace (age does not add retries)', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => {
			throw new Error('down');
		});
		cached('age-failed', ['/c/pub/y'], f);
		await vi.advanceTimersByTimeAsync(40_000);
		cached('age-failed', ['/c/pub/y'], f); // retry (failed 40 s ago)
		await vi.advanceTimersByTimeAsync(1_000);
		cached('age-failed', ['/c/pub/y'], f); // 1 s after that failure: no retry yet
		await vi.advanceTimersByTimeAsync(0);
		expect(f).toHaveBeenCalledTimes(2);
	});

	it('on window focus, refetches in-use entries older than 30 s (once), not fresh or unused ones', async () => {
		vi.useFakeTimers();
		const old = vi.fn(async () => 'o');
		const fresh = vi.fn(async () => 'f');
		const unused = vi.fn(async () => 'u');
		cached('focus-unused', ['/c/pub/a'], unused);
		const o = cached('focus-old', ['/c/pub/b'], old);
		await vi.advanceTimersByTimeAsync(31_000);
		const fr = cached('focus-fresh', ['/c/pub/c'], fresh);
		await vi.advanceTimersByTimeAsync(0);
		void o.data; // read just now (on screen)
		void fr.data;

		window.dispatchEvent(new Event('focus'));
		window.dispatchEvent(new Event('focus'));
		await vi.advanceTimersByTimeAsync(350);
		expect(old).toHaveBeenCalledTimes(2);
		expect(fresh).toHaveBeenCalledTimes(1);
		expect(unused).toHaveBeenCalledTimes(1);
	});

	it('refetches when the page becomes visible again, not when it is hidden', async () => {
		vi.useFakeTimers();
		const f = vi.fn(async () => 1);
		const e = cached('visible-old', ['/c/pub/v'], f);
		await vi.advanceTimersByTimeAsync(31_000);
		void e.data;
		const state = vi.spyOn(document, 'visibilityState', 'get');
		try {
			state.mockReturnValue('hidden');
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(350);
			expect(f).toHaveBeenCalledTimes(1);
			state.mockReturnValue('visible');
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.advanceTimersByTimeAsync(350);
			expect(f).toHaveBeenCalledTimes(2);
		} finally {
			state.mockRestore();
		}
	});

	it('revalidateOld() and onRefocus() handlers run on focus', async () => {
		vi.useFakeTimers();
		const handler = vi.fn();
		const off = onRefocus(handler);
		window.dispatchEvent(new Event('focus'));
		off();
		window.dispatchEvent(new Event('focus'));
		expect(handler).toHaveBeenCalledTimes(1);
		revalidateOld(); // callable directly too
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('outdated(): older than 30 s and not covered by live', () => {
		const now = 1_000_000;
		expect(outdated(now - 31_000, ['/settings'], now)).toBe(true);
		expect(outdated(now - 29_000, ['/settings'], now)).toBe(false);
		expect(outdated(0, ['/settings'], now)).toBe(false); // never fetched: nothing to revalidate
		setLiveCoverage(covers('/settings'));
		expect(outdated(now - 31_000, ['/settings'], now)).toBe(false);
		expect(outdated(now - 31_000, ['/settings', '/categories'], now)).toBe(true);
	});
});

describe('invalidateEveryTab (another tab of the forum)', () => {
	it('refreshes here and tells the other tabs', async () => {
		const other = new BroadcastChannel(TABS_CHANNEL);
		const heard: unknown[] = [];
		other.onmessage = (e) => heard.push(e.data);
		const f = vi.fn(async () => 1);
		cached('tabs-here', ['/badges-here'], f);
		await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
		invalidateEveryTab('/badges-here');
		await vi.waitFor(() => expect(heard).toEqual([{ invalidate: '/badges-here' }]));
		await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(2));
		other.close();
	});

	it("another tab's message refreshes this tab's entries, without passing it on", async () => {
		const other = new BroadcastChannel(TABS_CHANNEL);
		const heard: unknown[] = [];
		other.onmessage = (e) => heard.push(e.data);
		const f = vi.fn(async () => 1);
		cached('tabs-there', ['/badges-there'], f);
		await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
		other.postMessage({ invalidate: '/badges-there' });
		await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(2));
		other.postMessage({ invalidate: 42 }); // not a subpath: ignored
		await new Promise((r) => setTimeout(r, 50));
		expect(heard).toEqual([]);
		other.close();
	});
});
