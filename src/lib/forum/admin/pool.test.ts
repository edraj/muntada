import { describe, expect, it } from 'vitest';
import { pool } from './pool';

/** A task that takes a few ticks, recording when it starts and ends and how many run at once. */
function tracker() {
	const t = { now: 0, max: 0, log: [] as string[] };
	const work = (fail?: (n: number) => boolean) => async (n: number) => {
		t.log.push(`start ${n}`);
		t.max = Math.max(t.max, ++t.now);
		for (let i = 0; i < 3 + (n % 3); i++) await Promise.resolve();
		t.now--;
		if (fail?.(n)) {
			t.log.push(`fail ${n}`);
			throw new Error(`failed ${n}`);
		}
		t.log.push(`end ${n}`);
	};
	return { t, work };
}

describe('pool', () => {
	it('runs every item, at most `limit` at once, starting them in order', async () => {
		const { t, work } = tracker();
		await pool([...Array(10).keys()], 4, work());
		expect(t.max).toBe(4);
		expect(t.log.filter((l) => l.startsWith('start'))).toEqual(
			[...Array(10).keys()].map((n) => `start ${n}`)
		);
		expect(t.log.filter((l) => l.startsWith('end'))).toHaveLength(10);
	});

	it('after a failure starts nothing more, waits for what already started, then rejects', async () => {
		const { t, work } = tracker();
		const done = pool(
			[...Array(20).keys()],
			4,
			work((n) => n === 2)
		);
		await expect(done).rejects.toThrow('failed 2');
		const started = t.log.filter((l) => l.startsWith('start')).length;
		expect(started).toBeLessThan(20);
		// every item that started had ended (or failed) before the call rejected
		expect(t.now).toBe(0);
		expect(t.log.filter((l) => !l.startsWith('start'))).toHaveLength(started);
		// nothing starts later either
		for (let i = 0; i < 20; i++) await Promise.resolve();
		expect(t.log.filter((l) => l.startsWith('start'))).toHaveLength(started);
	});

	it('has nothing to do for no items', async () => {
		const { t, work } = tracker();
		await pool([], 4, work());
		expect(t.log).toEqual([]);
	});

	it('runs one at a time with a limit of 1', async () => {
		const { t, work } = tracker();
		await pool([1, 2, 3], 1, work());
		expect(t.max).toBe(1);
		expect(t.log).toEqual(['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
	});
});
