import { describe, expect, it } from 'vitest';
import { chatSlots, RUN_GAP_MS, type ChatItem } from './chat';

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const msg = (owner: string, createdAt: Date, o: Partial<ChatItem> = {}): ChatItem => ({
	owner,
	createdAt,
	sideAfter: false,
	newBefore: false,
	...o
});

describe('chatSlots', () => {
	it('groups one author’s messages into a run: name on the first, avatar on the last', () => {
		const slots = chatSlots(
			[msg('layla', at(3, 9, 0)), msg('layla', at(3, 9, 2)), msg('yusuf', at(3, 9, 5))],
			at(3, 8)
		);
		expect(slots.map((s) => [s.head, s.tail])).toEqual([
			[true, false],
			[false, true],
			[true, true]
		]);
		expect(slots.every((s) => s.day === null)).toBe(true);
	});

	it('puts a day separator where the day changes, and on the first reply after a fold', () => {
		const items = [msg('a', at(2, 23, 50)), msg('a', at(3, 0, 5))];
		const slots = chatSlots(items, at(2, 10));
		expect(slots[0].day).toBeNull();
		expect(slots[1].day).toEqual(at(3, 0, 5));
		// a new day breaks the run, though the gap is short
		expect(slots[0].tail).toBe(true);
		expect(slots[1].head).toBe(true);
		expect(chatSlots(items, null)[0].day).toEqual(at(2, 23, 50));
	});

	it('breaks a run at a pause, the new-replies mark and a side conversation', () => {
		const gap = new Date(at(3, 9).getTime() + RUN_GAP_MS + 1);
		expect(chatSlots([msg('a', at(3, 9)), msg('a', gap)], at(3, 8))[1].head).toBe(true);
		expect(
			chatSlots([msg('a', at(3, 9)), msg('a', at(3, 9, 1), { newBefore: true })], at(3, 8))[1].head
		).toBe(true);
		const side = chatSlots(
			[msg('a', at(3, 9), { sideAfter: true }), msg('a', at(3, 9, 1))],
			at(3, 8)
		);
		expect(side[0].tail).toBe(true);
		expect(side[1].head).toBe(true);
	});

	it('gives no slots for no messages', () => {
		expect(chatSlots([], at(3, 8))).toEqual([]);
	});
});
