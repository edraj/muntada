import { describe, expect, it } from 'vitest';
import { categoryIcon } from '$lib/components/forum/categoryIcons';
import { ICON_NAMES, iconFor } from './IconPicker.svelte';

describe('IconPicker', () => {
	it('offers only icons the front office renders (no silent fallback)', () => {
		const fallback = categoryIcon('__none__');
		for (const name of ICON_NAMES) {
			if (name !== 'hash') expect(categoryIcon(name), name).not.toBe(fallback);
			expect(iconFor(name), name).not.toBeNull();
		}
		expect(ICON_NAMES).toContain('circle-help'); // the seeded Q&A category's icon
	});

	it('knows nothing outside its list', () => {
		expect(iconFor('constructor')).toBeNull();
		expect(iconFor('not-an-icon')).toBeNull();
	});
});
