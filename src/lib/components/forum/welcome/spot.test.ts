import { describe, expect, it } from 'vitest';
import { LAYOUT_KEYS } from '$lib/layouts/keys';
import { welcomeSpot } from './spot';

describe('welcomeSpot', () => {
	it('puts the card in Saha’s and Jawab’s side column from 1100px', () => {
		expect(welcomeSpot('saha', true)).toBe('side');
		expect(welcomeSpot('jawab', true)).toBe('side');
	});

	it('puts it above the list everywhere else, and in Saha and Jawab below 1100px', () => {
		for (const l of LAYOUT_KEYS) expect(welcomeSpot(l, false), l).toBe('main');
		for (const l of ['default', 'classic', 'halqa'] as const)
			expect(welcomeSpot(l, true)).toBe('main');
	});
});
