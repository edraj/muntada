import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	create: vi.fn(),
	query: vi.fn(),
	getEntry: vi.fn(),
	fetchCategories: vi.fn()
}));
vi.mock('$lib/dmart/client', () => ({ create: h.create, query: h.query, getEntry: h.getEntry }));
vi.mock('./settings', () => ({ fetchCategories: h.fetchCategories }));

import { CATEGORY_KEY, isCategoryKey } from './admin/keys';
import {
	REPORTS_BATCH,
	allReportRecords,
	isTombstone,
	reportFields,
	reportPost,
	tombstone
} from './reports';
import type { Reply, Thread } from '$lib/model/types';

const cats = [
	{ key: 'a', tier: 'pub' },
	{ key: 'f', tier: 'priv' }
] as const;

beforeEach(() => {
	h.create.mockReset();
	h.query.mockReset();
	h.getEntry.mockReset();
	// the reported post is where the page says it is (readable at its stated subpath)
	h.getEntry.mockResolvedValue({ shortname: 't' });
	h.fetchCategories.mockReset();
	h.fetchCategories.mockResolvedValue([...cats]);
});

describe('reportFields', () => {
	it('threads and replies take their category; private follows the category tier', () => {
		expect(reportFields({ subpath: '/c/pub/a', shortname: 't' }, cats)).toEqual({
			category: 'a',
			private: false
		});
		expect(reportFields({ subpath: '/c/pub/a/t', shortname: 'r' }, cats)).toEqual({
			category: 'a',
			private: false
		});
		expect(reportFields({ subpath: '/c/priv/f', shortname: 't' }, cats)).toEqual({
			category: 'f',
			private: true
		});
		expect(reportFields({ subpath: '/profiles/x', shortname: 'p' }, cats)).toEqual({
			category: '',
			private: true
		});
		expect(reportFields({ subpath: '/c/pub/gone', shortname: 't' }, cats)).toEqual({
			category: 'gone',
			private: true
		});
		expect(reportFields({ subpath: '/c/pub/a', shortname: 't' }, cats, { category: 'f' })).toEqual({
			category: 'f',
			private: true
		});
	});
	it('a target under /c/priv/ is private whatever the category says (the path rule)', () => {
		// the category list still says pub (a move into priv not finished, or a stale list)
		expect(reportFields({ subpath: '/c/priv/a', shortname: 't' }, cats)).toEqual({
			category: 'a',
			private: true
		});
		expect(reportFields({ subpath: '/c/priv/a/t', shortname: 'r' }, cats)).toEqual({
			category: 'a',
			private: true
		});
		// and with a stored category, as the backfill reads a report filed that way
		expect(reportFields({ subpath: '/c/priv/a', shortname: 't' }, cats, { category: 'a' })).toEqual(
			{ category: 'a', private: true }
		);
	});
	it("a deleted category's tombstone (~key) stays private and never matches a live key", () => {
		const live = [...cats, { key: 'jobs', tier: 'pub' as const }];
		expect(tombstone('jobs')).toBe('~jobs');
		expect(isTombstone('~jobs')).toBe(true);
		expect(isTombstone('jobs')).toBe(false);
		// a new shared category with the same key exists: the tombstoned report stays admin-only
		expect(
			reportFields({ subpath: '/c/pub/jobs', shortname: 't' }, live, { category: '~jobs' })
		).toEqual({ category: '~jobs', private: true });
		// `~` can't be in a category key, so no live category can ever be named `~jobs`
		expect(CATEGORY_KEY.test('~jobs')).toBe(false);
		expect(isCategoryKey('~jobs')).toBe(false);
	});
	it('an empty or non-string stored category falls back to the path', () => {
		for (const category of ['', 7, null])
			expect(reportFields({ subpath: '/c/pub/a', shortname: 't' }, cats, { category })).toEqual({
				category: 'a',
				private: false
			});
	});
});

const post = (subpath: string) =>
	({ ref: { subpath, shortname: 't' } }) as unknown as Thread | Reply;
const body = () => h.create.mock.calls[0][3].payload.body;

describe('reportPost', () => {
	it('sends category and private', async () => {
		await reportPost(post('/c/pub/a'), 'spam', ' n ');
		expect(body()).toMatchObject({ category: 'a', private: false, note: 'n', status: 'open' });
		h.create.mockClear();
		await reportPost(post('/c/priv/f/x'), 'spam', '');
		expect(body()).toMatchObject({ category: 'f', private: true });
	});
	it('a post under c/priv is private even when the list says pub', async () => {
		await reportPost(post('/c/priv/a'), 'spam', '');
		expect(body()).toMatchObject({ category: 'a', private: true });
	});
	it('decides from a fresh category read: a category that went private since is private', async () => {
		h.fetchCategories.mockResolvedValue([{ key: 'a', tier: 'priv' }]);
		await reportPost(post('/c/pub/a'), 'spam', '');
		expect(h.fetchCategories).toHaveBeenCalledTimes(1);
		expect(body()).toMatchObject({ category: 'a', private: true });
	});
	it('a failed fresh read files the report private', async () => {
		h.fetchCategories.mockRejectedValue(new Error('down'));
		await reportPost(post('/c/pub/a'), 'spam', '');
		expect(body()).toMatchObject({ category: 'a', private: true });
	});
	it('reads the target once at its stated subpath; a readable one in a shared category is public', async () => {
		await reportPost(post('/c/pub/a'), 'spam', '');
		expect(h.getEntry).toHaveBeenCalledTimes(1);
		expect(h.getEntry).toHaveBeenCalledWith('content', '/c/pub/a', 't');
		expect(body()).toMatchObject({ category: 'a', private: false });
	});
	it('a target no longer readable at its stated subpath (moved, perhaps into priv) is filed private', async () => {
		h.getEntry.mockResolvedValue(null);
		await reportPost(post('/c/pub/a'), 'spam', '');
		expect(body()).toMatchObject({ category: 'a', private: true });
		h.create.mockClear();
		h.getEntry.mockRejectedValue(new Error('refused'));
		await reportPost(post('/c/pub/a'), 'spam', '');
		expect(body()).toMatchObject({ category: 'a', private: true });
	});
});

describe('allReportRecords', () => {
	const rec = (n: string) => ({ shortname: n });
	it('pages by shortname, 1000 at a time, until the total is reached', async () => {
		h.query
			.mockResolvedValueOnce({ records: [rec('a'), rec('b')], total: 3 })
			.mockResolvedValueOnce({ records: [rec('c')], total: 3 });
		const out = await allReportRecords('@payload.body.category:a', { space: 's' });
		expect(out.map((r) => r.shortname)).toEqual(['a', 'b', 'c']);
		expect(h.query).toHaveBeenCalledTimes(2);
		const [q0, o0] = h.query.mock.calls[0];
		expect(q0).toMatchObject({
			subpath: '/reports',
			search: '@payload.body.category:a',
			sort_by: 'shortname',
			limit: REPORTS_BATCH,
			offset: 0,
			retrieve_total: true
		});
		expect(REPORTS_BATCH).toBe(1000);
		expect(o0).toEqual({ space: 's' });
		expect(h.query.mock.calls[1][0]).toMatchObject({ offset: 2, limit: 1000 });
	});
	it('a page capped below the limit still continues; an empty page stops', async () => {
		h.query
			.mockResolvedValueOnce({ records: [rec('a')], total: 99 })
			.mockResolvedValueOnce({ records: [rec('b')], total: 99 })
			.mockResolvedValueOnce({ records: [], total: 99 });
		const out = await allReportRecords();
		expect(out.map((r) => r.shortname)).toEqual(['a', 'b']);
		expect(h.query.mock.calls.map(([q]) => q.offset)).toEqual([0, 1, 2]);
	});
});
