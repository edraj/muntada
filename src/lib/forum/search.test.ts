import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn(), getEntry: vi.fn(), excerpt: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ query: h.query, getEntry: h.getEntry }));
vi.mock('$lib/markdown', async (orig) => {
	const real = await orig<typeof import('$lib/markdown')>();
	h.excerpt.mockImplementation(real.excerpt);
	return { ...real, excerpt: h.excerpt };
});

import { cleanSearchText, hitUrl, searchPosts, type SearchHit } from './search';

type Q = {
	subpath: string;
	search?: string;
	filter_shortnames?: string[];
	filter_schema_names?: string[];
	limit?: number;
	offset?: number;
};

function rec(
	shortname: string,
	subpath: string,
	created: string,
	schema: string,
	body: Record<string, unknown>
) {
	return {
		resource_type: 'content',
		uuid: shortname,
		shortname,
		subpath,
		attributes: {
			is_active: true,
			owner_shortname: 'alice',
			created_at: created,
			updated_at: created,
			payload: { content_type: 'json', schema_shortname: schema, body }
		}
	};
}

const isSearch = (q: Q) => (q.search ?? '').includes('hello');

beforeEach(() => {
	vi.clearAllMocks();
	h.query.mockImplementation(async (q: Q) => {
		if (q.filter_shortnames?.length) {
			// title lookup for reply hits
			return {
				records: [
					rec('t_mem', 'c/mem/lounge', '2026-11-17T01:00:00', 'thread_discussion', {
						title: 'Lounge thread',
						body: ''
					})
				],
				total: 1
			};
		}
		if (q.subpath === '/c/pub')
			return {
				records: [
					rec('t_new', 'c/pub/general', '2026-11-17T09:00:00', 'thread_discussion', {
						title: 'Newest',
						body: 'hello **world**'
					}),
					rec('t_old', 'c/pub/general', '2026-11-17T05:00:00', 'thread_discussion', {
						title: 'Oldest',
						body: 'hello'
					})
				],
				total: 2
			};
		if (q.subpath === '/c/mem')
			return {
				records: [
					rec('r1', 'c/mem/lounge/t_mem', '2026-11-17T07:00:00', 'reply', { body: 'hello there' })
				],
				total: 1
			};
		return { records: [], total: 0 };
	});
});

describe('searchPosts', () => {
	it('queries every scope (one query each) and merges the hits by createdAt desc', async () => {
		const { hits } = await searchPosts('hello', { scopes: ['/c/pub', '/c/mem'] });
		const searches = h.query.mock.calls.map((c) => c[0] as Q).filter(isSearch);
		expect(searches.map((q) => q.subpath).sort()).toEqual(['/c/mem', '/c/pub']);
		expect(hits.map((x) => x.createdAt.getHours())).toEqual([9, 7, 5]);
		expect(hits.map((x) => x.kind)).toEqual(['thread', 'reply', 'thread']);
	});

	it('maps threads and replies to hits: a reply hit carries its shortname, a thread hit null', async () => {
		const {
			hits: [newest, replyHit]
		} = await searchPosts('hello', { scopes: ['/c/pub', '/c/mem'] });
		expect(newest).toMatchObject({
			kind: 'thread',
			thread: { subpath: '/c/pub/general', shortname: 't_new' },
			category: 'general',
			title: 'Newest',
			snippet: 'hello world',
			owner: 'alice',
			reply: null
		});
		expect(replyHit).toMatchObject({
			kind: 'reply',
			thread: { subpath: '/c/mem/lounge', shortname: 't_mem' },
			category: 'lounge',
			title: 'Lounge thread',
			snippet: 'hello there',
			reply: 'r1'
		});
	});

	it('asks only for replies and thread-schema records, and drops any other that comes back', async () => {
		h.query.mockImplementation(async (q: Q) =>
			q.subpath === '/c/pub'
				? {
						records: [
							rec('bare', 'c/pub/general', '2026-11-17T09:00:00', '', { title: 'hello bare' }),
							rec('odd', 'c/pub/general', '2026-11-17T08:00:00', 'report', { title: 'hello odd' }),
							rec('ok', 'c/pub/general', '2026-11-17T07:00:00', 'thread_discussion', {
								title: 'hello ok'
							})
						],
						total: 3
					}
				: { records: [], total: 0 }
		);
		const { hits } = await searchPosts('hello', { scopes: ['/c/pub'], limit: 5 });
		expect(hits.map((x) => x.thread.shortname)).toEqual(['ok']);
		const [q] = h.query.mock.calls.map((c) => c[0] as Q).filter(isSearch);
		expect(q.search).toContain('@payload.schema_shortname:reply|thread_*');
	});

	it('narrows to a post type', async () => {
		await searchPosts('hello', { scopes: ['/c/pub'], postType: 'question' });
		const [q] = h.query.mock.calls.map((c) => c[0] as Q).filter(isSearch);
		expect(q.subpath).toBe('/c/pub');
		expect(q.filter_schema_names).toEqual(['thread_question']);
	});

	it('searchPosts narrowed to a category queries only its folder', async () => {
		h.query.mockImplementation(async (q: Q) =>
			q.subpath === '/c/priv/f'
				? {
						records: [
							rec('t_f', 'c/priv/f', '2026-11-17T09:00:00', 'thread_discussion', {
								title: 'hello f'
							})
						],
						total: 1
					}
				: { records: [], total: 0 }
		);
		const { hits } = await searchPosts('hello', { scopes: ['/c/priv/f'] });
		const searches = h.query.mock.calls.map((c) => c[0] as Q).filter(isSearch);
		expect(searches.map((q) => q.subpath)).toEqual(['/c/priv/f']);
		expect(hits.map((x) => [x.category, x.thread.shortname])).toEqual([['f', 't_f']]);
	});

	it('runs on filters alone, with the filter clauses in the search', async () => {
		await searchPosts('', { scopes: ['/c/pub/a'], filters: { tag: 'x' } });
		expect(h.query).toHaveBeenCalledTimes(1);
		const [q] = h.query.mock.calls.map((c) => c[0] as Q);
		expect(q.search).toContain('@payload.body.tags:x');
		expect(q.search).toContain('@payload.schema_shortname:thread_*');
	});

	it('asks nothing without text or filters', async () => {
		await searchPosts('', { scopes: ['/c/pub/a'], filters: {} });
		await searchPosts('', { scopes: ['/c/pub/a'] });
		expect(h.query).not.toHaveBeenCalled();
	});

	it('asks nothing when the filters can match nothing (solved with no Q&A type)', async () => {
		await searchPosts('hello', {
			scopes: ['/c/pub'],
			filters: { status: 'solved' },
			qaSchemas: []
		});
		expect(h.query).not.toHaveBeenCalled();
	});

	it('counts the date filter back from `now`', async () => {
		await searchPosts('', {
			scopes: ['/c/pub'],
			filters: { date: 'd' },
			now: new Date('2026-12-01T00:00:00Z')
		});
		const [q] = h.query.mock.calls.map((c) => c[0] as Q);
		expect(q.search).toContain('@created_at:[1795996800000 32503679999000]');
	});

	it('ends the search with the mute clauses and skips muted scopes', async () => {
		await searchPosts('hello', {
			scopes: ['/c/pub', '/c/mem/lounge'],
			mutes: { members: ['bob'], categories: [{ tier: 'mem', key: 'lounge' }] }
		});
		const qs = h.query.mock.calls.map((c) => c[0] as Q).filter(isSearch);
		expect(qs.map((q) => q.subpath)).toEqual(['/c/pub']);
		expect(qs[0].search).toMatch(/ -@owner_shortname:bob -@subpath:\/c\/mem\/lounge$/);
	});

	it('asks nothing without a scope', async () => {
		expect((await searchPosts('hello', { scopes: [] })).hits).toEqual([]);
		expect(h.query).not.toHaveBeenCalled();
	});

	it('pages over the merged list', async () => {
		const { hits } = await searchPosts('hello', {
			scopes: ['/c/pub', '/c/mem'],
			offset: 1,
			limit: 1
		});
		expect(hits.map((x) => x.kind)).toEqual(['reply']);
		for (const q of h.query.mock.calls.map((c) => c[0] as Q).filter(isSearch)) {
			expect(q).toMatchObject({ offset: 0, limit: 2 });
		}
	});

	it('keeps the threads it read: the thread hits, and the threads of the reply hits', async () => {
		const { threads } = await searchPosts('hello', { scopes: ['/c/pub', '/c/mem'] });
		expect([...threads.keys()].sort()).toEqual([
			'/c/mem/lounge/t_mem',
			'/c/pub/general/t_new',
			'/c/pub/general/t_old'
		]);
		expect(threads.get('/c/pub/general/t_new')).toMatchObject({
			shortname: 't_new',
			category: 'general',
			owner: 'alice',
			body: { title: 'Newest', body: 'hello **world**' }
		});
		expect(threads.get('/c/mem/lounge/t_mem')?.body.title).toBe('Lounge thread');
	});

	it("reads the reply hits' threads by name in their scope", async () => {
		await searchPosts('hello', { scopes: ['/c/pub', '/c/mem'] });
		const byName = h.query.mock.calls.map((c) => c[0] as Q).filter((q) => q.filter_shortnames);
		expect(byName.map((q) => [q.subpath, q.filter_shortnames])).toEqual([['/c/mem', ['t_mem']]]);
	});

	it('excerpts only the hits of the page', async () => {
		await searchPosts('hello', { scopes: ['/c/pub', '/c/mem'], offset: 1, limit: 1 });
		expect(h.excerpt).toHaveBeenCalledTimes(1);
		expect(h.excerpt).toHaveBeenCalledWith('hello there', expect.any(Number));
	});

	it('does not query for blank text', async () => {
		expect((await searchPosts('  ( @ ) ', { scopes: ['/c/pub'] })).hits).toEqual([]);
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('hitUrl', () => {
	const base = {
		thread: { subpath: '/c/pub/general', shortname: 't1' },
		category: 'general',
		title: 'T',
		snippet: 's',
		owner: 'alice',
		createdAt: new Date('2026-11-17T09:00:00')
	};
	const threadHit: SearchHit = { ...base, kind: 'thread', reply: null };
	const replyHit: SearchHit = { ...base, kind: 'reply', reply: 'r1' };

	it('hitUrl: a thread hit opens the thread; a reply hit lands on the reply', () => {
		expect(hitUrl(threadHit)).toBe('/t/general/t1');
		expect(hitUrl({ ...replyHit, reply: 'رد_1' })).toBe(
			`/t/general/t1#${encodeURIComponent('رد_1')}`
		);
	});
});

describe('cleanSearchText', () => {
	it('keeps words and drops search syntax', () => {
		expect(cleanSearchText('  hello   @payload.body.x:y (a or b) -c "d" ')).toBe(
			'hello payload.body.x y a b c d'
		);
		expect(cleanSearchText('مرحبا بكم')).toBe('مرحبا بكم');
	});
});
