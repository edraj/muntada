import { describe, expect, it } from 'vitest';
import { MAX_BULK, pickAfterClick, pickAll, synced, withItems, without } from './bulkPick';

const order = ['a', 'b', 'c', 'd', 'e', 'f'];
const keys = (s: Set<string>) => [...s].sort();

describe('pickAfterClick', () => {
	it('ticks and unticks one key without shift', () => {
		const on = pickAfterClick(order, new Set(), null, 'c', false);
		expect(keys(on.picked)).toEqual(['c']);
		expect(on.anchor).toBe('c');
		expect(on.capped).toBe(false);
		const off = pickAfterClick(order, on.picked, on.anchor, 'c', false);
		expect(keys(off.picked)).toEqual([]);
	});

	it('shift-click ticks the range from the anchor, either way', () => {
		const first = pickAfterClick(order, new Set(), null, 'b', false);
		const down = pickAfterClick(order, first.picked, first.anchor, 'e', true);
		expect(keys(down.picked)).toEqual(['b', 'c', 'd', 'e']);
		const up = pickAfterClick(order, new Set(['e']), 'e', 'c', true);
		expect(keys(up.picked)).toEqual(['c', 'd', 'e']);
	});

	it('shift-click on a ticked key unticks the range', () => {
		const r = pickAfterClick(order, new Set(['a', 'b', 'c', 'd']), 'a', 'c', true);
		expect(keys(r.picked)).toEqual(['d']);
	});

	it('a shift-click with no anchor on the page flips the key alone', () => {
		expect(keys(pickAfterClick(order, new Set(), null, 'd', true).picked)).toEqual(['d']);
		expect(keys(pickAfterClick(order, new Set(['z']), 'z', 'd', true).picked)).toEqual(['d', 'z']);
	});

	it('stops at the limit, ticking the anchor side first, and says so', () => {
		const r = pickAfterClick(order, new Set(['a']), 'b', 'f', true, 3);
		expect(keys(r.picked)).toEqual(['a', 'b', 'c']);
		expect(r.capped).toBe(true);
		const one = pickAfterClick(order, new Set(['a', 'b', 'c']), null, 'd', false, 3);
		expect(keys(one.picked)).toEqual(['a', 'b', 'c']);
		expect(one.capped).toBe(true);
		// unticking is never capped
		expect(pickAfterClick(order, one.picked, 'd', 'a', false, 3).capped).toBe(false);
	});

	it('takes a map of picked items', () => {
		const r = pickAfterClick(order, new Map([['a', 1]]), 'a', 'b', true);
		expect(keys(r.picked)).toEqual(['a', 'b']);
	});
});

describe('pickAll', () => {
	it('takes the first MAX_BULK keys once each', () => {
		const many = Array.from({ length: MAX_BULK + 5 }, (_, i) => `k${i}`);
		const r = pickAll([...many, 'k0']);
		expect(r.picked.size).toBe(MAX_BULK);
		expect(r.picked.has('k0')).toBe(true);
		expect(r.picked.has(`k${MAX_BULK}`)).toBe(false);
		expect(r.capped).toBe(true);
		expect(pickAll(['a', 'b', 'a']).capped).toBe(false);
	});
});

describe('the selection maps', () => {
	it('withItems keeps picked items and takes the known ones for new keys', () => {
		const picked = new Map([['a', 'A1']]);
		const known = new Map([
			['a', 'A2'],
			['b', 'B']
		]);
		expect([...withItems(['a', 'b', 'c'], picked, known)]).toEqual([
			['a', 'A1'],
			['b', 'B']
		]);
	});

	it('without drops keys', () => {
		expect([
			...without(
				new Map([
					['a', 1],
					['b', 2]
				]),
				['a']
			)
		]).toEqual([['b', 2]]);
	});

	it('synced keeps the rows still there with their latest copy, else says nothing changed', () => {
		const a = { id: 'a' };
		const a2 = { id: 'a' };
		const b = { id: 'b' };
		const picked = new Map([
			['a', a],
			['b', b]
		]);
		expect(
			synced(
				picked,
				new Map([
					['a', a],
					['b', b]
				])
			)
		).toBeNull();
		expect([...(synced(picked, new Map([['a', a2]])) ?? [])]).toEqual([['a', a2]]);
	});
});
