import { describe, expect, it, vi } from 'vitest';
import type { ForumSettings } from '$lib/model/types';
import { CATEGORY_KEY } from './keys';
import { moveSection, orderedLike, reorderSections, sectionKeyFor } from './sectionsAdmin';

const h = vi.hoisted(() => ({ stored: null as unknown }));
vi.mock('$lib/dmart/client', () => ({ patch: vi.fn() }));
// the settings write: the change is applied to the settings as stored when it runs
vi.mock('./settingsAdmin', () => ({
	updateSettings: vi.fn(async (change: (s: ForumSettings) => ForumSettings) => {
		h.stored = change(h.stored as ForumSettings);
		return h.stored;
	})
}));

const S = [
	{ key: 'help', name: { en: 'Help' } },
	{ key: 'community', name: { en: 'Community' } }
];

describe('sectionKeyFor', () => {
	it('makes a unique, valid key', () => {
		expect(sectionKeyFor({ en: 'Help & Q&A' }, ['help_q_a'])).toMatch(CATEGORY_KEY);
		expect(sectionKeyFor({ en: 'Help & Q&A' }, ['help_q_a'])).not.toBe('help_q_a');
		expect(sectionKeyFor({ ar: 'المقهى' }, [])).toMatch(CATEGORY_KEY);
	});
	it('is valid for a long name and for one with no letters', () => {
		expect(sectionKeyFor({ en: 'x'.repeat(200) }, [])).toMatch(CATEGORY_KEY);
		expect(sectionKeyFor({ en: '!!!' }, [])).toMatch(CATEGORY_KEY);
	});
});

describe('moveSection', () => {
	it('moves a section one place, and not past the ends', () => {
		expect(moveSection(S, 'community', -1).map((s) => s.key)).toEqual(['community', 'help']);
		expect(moveSection(S, 'help', -1)).toEqual(S);
		expect(moveSection(S, 'community', 1)).toEqual(S);
	});
});

describe('orderedLike (a reorder saved onto the sections as stored now)', () => {
	const fresh = [
		{ key: 'help', name: { en: 'Help, renamed meanwhile' } },
		{ key: 'community', name: { en: 'Community' } },
		{ key: 'added', name: { en: 'Added meanwhile' } }
	];
	it("keeps the stored sections (a rename, an add) in the caller's order, new ones last", () => {
		expect(orderedLike(fresh, ['community', 'help'])).toEqual([fresh[1], fresh[0], fresh[2]]);
	});
	it('skips a key that is gone, and keeps the stored order of every unnamed one', () => {
		const more = [...fresh, { key: 'also', name: { en: 'Also new' } }];
		expect(orderedLike(more, ['gone', 'community']).map((s) => s.key)).toEqual([
			'community',
			'help',
			'added',
			'also'
		]);
	});
});

describe('reorderSections', () => {
	it('reorders the sections as stored when it saves, not the list the page showed', async () => {
		const shown = [
			{ key: 'help', name: { en: 'Help' } },
			{ key: 'community', name: { en: 'Community' } }
		];
		// meanwhile: help renamed, one section added
		h.stored = {
			sections: [
				{ key: 'help', name: { en: 'Help desk' } },
				{ key: 'community', name: { en: 'Community' } },
				{ key: 'events', name: { en: 'Events' } }
			]
		};
		await reorderSections(moveSection(shown, 'community', -1));
		expect((h.stored as ForumSettings).sections).toEqual([
			{ key: 'community', name: { en: 'Community' } },
			{ key: 'help', name: { en: 'Help desk' } },
			{ key: 'events', name: { en: 'Events' } }
		]);
	});
});
