import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { minuteClock } from './clock.svelte';

describe('minuteClock', () => {
	let stop: (() => void) | null = null;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 11, 3, 23, 58, 30));
	});
	afterEach(() => {
		stop?.();
		stop = null;
		vi.useRealTimers();
	});

	function start() {
		let clock!: { readonly now: Date };
		stop = $effect.root(() => {
			clock = minuteClock();
		});
		flushSync();
		return clock;
	}

	it('moves on once a minute, across midnight', () => {
		const clock = start();
		expect(clock.now).toEqual(new Date(2026, 11, 3, 23, 58, 30));
		vi.advanceTimersByTime(59_000);
		expect(clock.now).toEqual(new Date(2026, 11, 3, 23, 58, 30));
		vi.advanceTimersByTime(1_000);
		expect(clock.now).toEqual(new Date(2026, 11, 3, 23, 59, 30));
		vi.advanceTimersByTime(60_000);
		expect(clock.now.getDate()).toBe(4);
	});

	it('moves on at once when the window comes back', () => {
		const clock = start();
		vi.setSystemTime(new Date(2026, 11, 4, 9, 0));
		window.dispatchEvent(new Event('focus'));
		expect(clock.now).toEqual(new Date(2026, 11, 4, 9, 0));
	});

	it('stops with its owner', () => {
		const clock = start();
		stop?.();
		stop = null;
		vi.advanceTimersByTime(120_000);
		expect(clock.now).toEqual(new Date(2026, 11, 3, 23, 58, 30));
	});
});
