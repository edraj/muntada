import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	update: vi.fn()
}));

vi.mock('$lib/dmart/client', () => ({ ...c, DmartError: class extends Error {} }));
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));

import { defaultSettings } from '$lib/model/defaults';
import { FORUM_PAGE_MAX } from '$lib/model/forumPages';
import { saveForumPages, storedForumPages } from './forumPagesAdmin';

const settings = (pages = { rules: false, about: false }) => ({
	shortname: 'forum',
	payload: {
		body: {
			...defaultSettings({ name: { en: 'M' }, locale: 'en', preset: 'daftar' }),
			pages
		}
	}
});

/** The entries the mocked dmart holds, by shortname under /settings. */
let stored: Record<string, unknown>;

beforeEach(() => {
	Object.values(c).forEach((f) => f.mockReset());
	stored = { forum: settings() };
	c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) => stored[sn] ?? null);
	c.create.mockResolvedValue({});
	c.update.mockResolvedValue(undefined);
});

const pagesWrite = () =>
	[...c.create.mock.calls, ...c.update.mock.calls].filter(([, , sn]) => sn === 'pages');
const settingsWrites = () => c.update.mock.calls.filter(([, , sn]) => sn === 'forum');

describe('saveForumPages', () => {
	it('stores blank text as no page, and always both keys', () => {
		expect(storedForumPages({ rules: '  \n', about: '# Hi' })).toEqual({
			rules: '',
			about: '# Hi'
		});
	});

	it('creates the entry the first time, then flags the written pages in the settings', async () => {
		expect(await saveForumPages({ rules: 'Be kind.', about: ' ' })).toEqual({
			rules: true,
			about: false
		});
		expect(c.create).toHaveBeenCalledWith('content', '/settings', 'pages', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'forum_pages',
				body: { rules: 'Be kind.', about: '' }
			}
		});
		expect(c.update).toHaveBeenCalledTimes(1);
		const [, , , attrs] = settingsWrites()[0];
		expect(attrs.payload.body.pages).toEqual({ rules: true, about: false });
		// the entry is written before the flags
		expect(c.create.mock.invocationCallOrder[0]).toBeLessThan(c.update.mock.invocationCallOrder[0]);
	});

	it('updates an existing entry, and leaves the settings alone when the flags are as stored', async () => {
		stored.pages = { shortname: 'pages' };
		stored.forum = settings({ rules: true, about: false });
		await saveForumPages({ rules: 'Be kinder.', about: '' });
		expect(c.create).not.toHaveBeenCalled();
		expect(pagesWrite()).toHaveLength(1);
		expect(settingsWrites()).toHaveLength(0);

		// clearing Rules sends it empty, and takes its flag off
		await saveForumPages({ rules: '', about: '' });
		expect(pagesWrite()[1][3].payload.body).toEqual({ rules: '', about: '' });
		expect(settingsWrites()[0][3].payload.body.pages).toEqual({ rules: false, about: false });
	});

	it('sends nothing for a page past the limit', async () => {
		await expect(
			saveForumPages({ rules: 'x'.repeat(FORUM_PAGE_MAX + 1), about: '' })
		).rejects.toThrow('sitepages.err_too_long');
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});
});
