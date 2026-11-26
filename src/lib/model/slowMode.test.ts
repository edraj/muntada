import { describe, expect, it } from 'vitest';
import {
	SlowModeError,
	asSlowMode,
	countdown,
	guardSlowMode,
	slowLabel,
	slowModeOf,
	slowRefusalSeconds,
	slowSeconds
} from './slowMode';

describe('slow mode', () => {
	it('reads only the offered intervals', () => {
		expect(slowSeconds(60)).toBe(60);
		for (const v of [0, 45, -10, '60', null, undefined]) expect(slowSeconds(v)).toBe(0);
	});

	it("a thread's own interval wins over its category's", () => {
		expect(slowModeOf({ slow_mode_seconds: 60 })).toEqual({ seconds: 60, scope: 'category' });
		expect(slowModeOf({ slow_mode_seconds: 60 }, { slow_mode_seconds: 10 })).toEqual({
			seconds: 10,
			scope: 'thread'
		});
		expect(slowModeOf({ slow_mode_seconds: null }, {})).toBeNull();
		expect(slowModeOf(null)).toBeNull();
	});

	it('reads the seconds left from dmart’s refusal, wherever the plugin’s text sits', () => {
		const msg = 'plugin rejected create: montada:slow:42 (montada_guard)';
		expect(slowRefusalSeconds(msg)).toBe(42);
		expect(slowRefusalSeconds('plugin rejected create: thread is locked')).toBeNull();
		expect(slowRefusalSeconds(undefined)).toBeNull();
		const e = asSlowMode(new Error(msg));
		expect(e).toBeInstanceOf(SlowModeError);
		expect((e as SlowModeError).seconds).toBe(42);
		const other = new Error('boom');
		expect(asSlowMode(other)).toBe(other);
	});

	it('names an interval and counts down', () => {
		expect(slowLabel(10)).toEqual({ key: 'slowmode.seconds', n: 10 });
		expect(slowLabel(300)).toEqual({ key: 'slowmode.minutes', n: 5 });
		expect(slowLabel(3600)).toEqual({ key: 'slowmode.hours', n: 1 });
		expect(countdown(42)).toBe('0:42');
		expect(countdown(60)).toBe('1:00');
		expect(countdown(41.2)).toBe('0:42');
		expect(countdown(3600)).toBe('1:00:00');
		expect(countdown(-3)).toBe('0:00');
	});

	it('is in force only with a montada_guard that has it', () => {
		const st = (version: string | null, active = true, space = 'montada') => ({
			space,
			plugins: { montada_guard: { active, version } }
		});
		expect(guardSlowMode(st('1.1.0'), 'montada')).toBe(true);
		expect(guardSlowMode(st('1.2.3'), 'montada')).toBe(true);
		expect(guardSlowMode(st('2.0.0'), 'montada')).toBe(true);
		expect(guardSlowMode(st('1.0.0'), 'montada')).toBe(false);
		expect(guardSlowMode(st(null), 'montada')).toBe(false);
		expect(guardSlowMode(st('1.1.0', false), 'montada')).toBe(false);
		expect(guardSlowMode(st('1.1.0', true, 'other'), 'montada')).toBe(false);
		expect(guardSlowMode(null, 'montada')).toBe(false);
	});
});
