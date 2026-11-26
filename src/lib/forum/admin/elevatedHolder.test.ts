import { describe, expect, it, vi } from 'vitest';
import type { ElevatedSession } from '$lib/dmart/client';
import { createElevatedHolder } from './elevatedHolder';

const fake = (): ElevatedSession & { close: ReturnType<typeof vi.fn> } => ({
	ops: {} as ElevatedSession['ops'],
	open: true,
	close: vi.fn(async () => {})
});

describe('createElevatedHolder', () => {
	it('a sign-in that resolves after drop() is closed, and is never adopted', () => {
		const h = createElevatedHolder();
		const mine = h.epoch; // Apply pressed, sign-in pending
		h.drop(); // dialog destroyed / pagehide / Cancel
		const late = fake();
		expect(h.adopt(mine, late)).toBe(false);
		expect(late.close).toHaveBeenCalledTimes(1);
		expect(h.ops).toBeNull();
	});

	it('an adopted session is signed out by drop(), once', () => {
		const h = createElevatedHolder();
		const s = fake();
		expect(h.adopt(h.epoch, s)).toBe(true);
		expect(h.ops).toBe(s.ops);
		h.drop();
		h.drop();
		expect(s.close).toHaveBeenCalledTimes(1);
		expect(h.ops).toBeNull();
	});

	it('release() signs out but keeps the prompt current', () => {
		const h = createElevatedHolder();
		const n = h.epoch;
		const s = fake();
		h.adopt(n, s);
		h.release();
		expect(s.close).toHaveBeenCalledTimes(1);
		expect(h.isCurrent(n)).toBe(true);
	});
});
