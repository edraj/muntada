import { describe, expect, it } from 'vitest';
import {
	FORUM_PAGE_MAX,
	blankForumPages,
	forumPagesErrors,
	forumPagesSet,
	noForumPages,
	normalizeForumPages,
	normalizeForumPagesSet
} from './forumPages';
import { forumPagesSchema, forumSettingsSchema } from './schemas';

describe('forum pages', () => {
	it('reads a stored body with both pages; dmart leaves an empty one out', () => {
		expect(normalizeForumPages({ rules: '# Be kind' })).toEqual({ rules: '# Be kind', about: '' });
		expect(normalizeForumPages({ rules: 3, about: ['x'] })).toEqual(blankForumPages());
		for (const raw of [null, undefined, 'x', []])
			expect(normalizeForumPages(raw)).toEqual(blankForumPages());
	});

	it('reads the settings flags: only a stored true is a written page', () => {
		expect(normalizeForumPagesSet({ rules: true, about: 'true' })).toEqual({
			rules: true,
			about: false
		});
		expect(normalizeForumPagesSet(undefined)).toEqual(noForumPages());
	});

	it('flags the pages that hold text (blank is none)', () => {
		expect(forumPagesSet({ rules: ' \n ', about: 'Hi' })).toEqual({ rules: false, about: true });
	});

	it('refuses a page past the limit, as the schema does', () => {
		const max = 'x'.repeat(FORUM_PAGE_MAX);
		expect(forumPagesErrors({ rules: max, about: max })).toEqual([]);
		expect(forumPagesErrors({ rules: max + 'x', about: '' })).toEqual(['sitepages.err_too_long']);
		expect(forumPagesSchema.properties.rules.maxLength).toBe(FORUM_PAGE_MAX);
		expect(forumPagesSchema.properties.about.maxLength).toBe(FORUM_PAGE_MAX);
		expect(forumPagesSchema.additionalProperties).toBe(false);
		expect(forumSettingsSchema.properties.pages).toMatchObject({
			properties: { rules: { type: 'boolean' }, about: { type: 'boolean' } },
			additionalProperties: false
		});
	});
});
