import { describe, expect, it } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import type { Category, ForumSettings } from '$lib/model/types';
import { pageLayout, snapshotLayout } from './current.svelte';
import { contentLayout } from './resolve';

const defaults = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' });

const cat = (key: string, o: Partial<Category> = {}): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	section: null,
	layout: null,
	...o
});

describe('pageLayout', () => {
	it('changes only when snapshotted', () => {
		snapshotLayout({ ...defaults, layout: 'default' }, []);
		expect(pageLayout.forum).toBe('default');
		expect(pageLayout.shell).toBe('default');
	});
	it('reads missing settings as Default', () => {
		snapshotLayout(null, []);
		expect(pageLayout.forum).toBe('default');
	});
	it('reads an unknown forum layout (a newer Montada) as Default', () => {
		snapshotLayout({ ...defaults, layout: 'bogus' as never }, []);
		expect(pageLayout.forum).toBe('default');
		expect(pageLayout.shell).toBe('default');
	});
	it('keeps the snapshot when the settings change until the next snapshot', () => {
		const s: ForumSettings = { ...defaults, layout: 'default' };
		snapshotLayout(s, []);
		s.layout = 'classic';
		expect(pageLayout.shell).toBe('default');
		snapshotLayout(s, []);
		expect(pageLayout.shell).toBe('classic');
	});
	it("a category's override is read from the snapshot, not the live category", () => {
		const live = cat('q', { layout: 'default' });
		const snap = cat('q', { layout: 'classic' });
		expect(contentLayout('default', live, [snap])).toBe('classic');
	});
});
