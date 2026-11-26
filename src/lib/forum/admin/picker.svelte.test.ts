import { describe, expect, it } from 'vitest';
import { MAX_BULK } from './bulkPick';
import { Picker } from './picker.svelte';

type Item = { id: string; locked?: boolean };
const ORDER = ['a', 'b', 'c', 'd'];

function picker(): Picker<Item> {
	const p = new Picker<Item>();
	p.start('scope');
	for (const id of ORDER) p.register(id, { id });
	return p;
}

describe('Picker', () => {
	it('ticks a key and a shift-click range with the items the page registered', () => {
		const p = picker();
		expect(p.active).toBe(true);
		expect(p.scope).toBe('scope');
		p.click('b', false, ORDER);
		p.click('d', true, ORDER);
		expect(p.keys).toEqual(['b', 'c', 'd']);
		expect(p.items.map((x) => x.id)).toEqual(['b', 'c', 'd']);
		expect(p.has('a')).toBe(false);
	});

	it('leaves out a key whose checkbox left the page before it was ticked', () => {
		const p = new Picker<Item>();
		p.start();
		const gone = p.register('x', { id: 'x' });
		gone();
		p.click('x', false, ['x']);
		expect(p.size).toBe(0);
	});

	it('select all stops at the limit and says so', () => {
		const p = new Picker<Item>();
		p.start();
		const rows = Array.from({ length: MAX_BULK + 1 }, (_, i) => ({
			key: `k${i}`,
			item: { id: `k${i}` }
		}));
		p.pickAll(rows);
		expect(p.size).toBe(MAX_BULK);
		expect(p.capped).toBe(true);
		p.drop(['k0']);
		expect(p.size).toBe(MAX_BULK - 1);
		expect(p.capped).toBe(false);
	});

	it('sync drops rows that left the list and keeps the latest copy; update puts one in', () => {
		const p = picker();
		p.click('a', false, ORDER);
		p.click('b', false, ORDER);
		const fresh = { id: 'a', locked: true };
		p.sync(new Map([['a', fresh]]));
		expect(p.keys).toEqual(['a']);
		expect(p.items[0]).toBe(fresh);
		p.update([
			['a', { id: 'a', locked: false }],
			['z', { id: 'z' }]
		]);
		expect(p.items).toEqual([{ id: 'a', locked: false }]);
	});

	it('a run freezes the selection; only a forced stop ends it then', () => {
		const p = picker();
		p.click('a', false, ORDER);
		p.busy = true;
		p.click('b', false, ORDER);
		p.sync(new Map());
		p.stop();
		expect(p.keys).toEqual(['a']);
		expect(p.active).toBe(true);
		p.stop(true);
		expect(p.active).toBe(false);
		expect(p.size).toBe(0);
	});
});
