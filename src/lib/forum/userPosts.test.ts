import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn(), getEntry: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({
	query: h.query,
	getEntry: h.getEntry,
	payloadUrl: (rt: string, subpath: string, shortname: string, ext: string) =>
		`http://dmart/public/payload/${rt}/montada${subpath}/${shortname}.${ext}`
}));

import { profileCard, recentByUser } from './userPosts';
import { forgetProfile, getProfile, primeProfiles } from './profiles';

type Q = { subpath: string; search?: string; filter_schema_names?: string[] };

const rec = (shortname: string, subpath: string, created: string, schema: string) => ({
	resource_type: 'content',
	uuid: shortname,
	shortname,
	subpath,
	attributes: {
		is_active: true,
		owner_shortname: 'alice',
		created_at: created,
		updated_at: created,
		payload: { content_type: 'json', schema_shortname: schema, body: { title: shortname } }
	}
});

beforeEach(() => {
	vi.clearAllMocks();
	forgetProfile();
	h.query.mockResolvedValue({ records: [], total: 0 });
});

describe('recentByUser', () => {
	it("queries each tier for the user's threads and replies and merges them newest first", async () => {
		h.query.mockImplementation(async (q: Q) => {
			const reply = q.filter_schema_names?.includes('reply');
			if (q.subpath === '/c/pub')
				return reply
					? { records: [rec('r1', 'c/pub/general/t1', '2026-11-17T05:00:00', 'reply')], total: 1 }
					: {
							records: [rec('t1', 'c/pub/general', '2026-11-17T04:00:00', 'thread_discussion')],
							total: 1
						};
			if (q.subpath === '/c/mem' && !reply)
				return {
					records: [rec('t2', 'c/mem/lounge', '2026-11-17T06:00:00', 'thread_discussion')],
					total: 1
				};
			return { records: [], total: 0 };
		});
		const out = await recentByUser('alice', ['/c/pub', '/c/mem'], 5);
		expect(out.threads.map((t) => t.shortname)).toEqual(['t2', 't1']);
		expect(out.replies.map((r) => r.shortname)).toEqual(['r1']);
		const calls = h.query.mock.calls.map((c) => c[0] as Q);
		expect(calls).toHaveLength(4);
		for (const q of calls) expect(q.search).toContain('@owner_shortname:alice');
		for (const q of calls.filter((c) => !c.filter_schema_names))
			expect(q.search).toContain('@payload.schema_shortname:thread_*');
	});

	it('with replies: false sends only the thread queries', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		const out = await recentByUser('alice', ['/c/pub', '/c/mem'], 100, { replies: false });
		expect(out.replies).toEqual([]);
		const calls = h.query.mock.calls.map((c) => c[0] as Q);
		expect(calls).toHaveLength(2);
		for (const q of calls) expect(q.filter_schema_names).toBeUndefined();
	});

	it('queries a category scope as its own folder, and nothing without a scope', async () => {
		await recentByUser('alice', ['/c/priv/f']);
		expect([...new Set(h.query.mock.calls.map((c) => (c[0] as Q).subpath))]).toEqual(['/c/priv/f']);
		h.query.mockClear();
		expect(await recentByUser('alice', [])).toEqual({ threads: [], replies: [] });
		expect(h.query).not.toHaveBeenCalled();
	});

	it('never puts a malformed name into the search', async () => {
		expect(await recentByUser('a b:@x', ['/c/pub'])).toEqual({ threads: [], replies: [] });
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('profileCard', () => {
	it('reads the profile entry (which has no subpath in the response) with its join date and avatar', async () => {
		h.getEntry.mockResolvedValue({
			shortname: 'profile',
			uuid: 'u',
			owner_shortname: 'alice',
			created_at: '2026-11-17T08:57:47.306212',
			updated_at: '2026-11-17T08:57:47.306212',
			payload: {
				content_type: 'json',
				schema_shortname: 'profile',
				body: { displayname: 'Alice', bio: 'hi', locale: 'en' }
			},
			attachments: {
				media: [
					{
						shortname: 'avatar',
						attributes: { updated_at: '2026-11-17T09:00:00', payload: { body: 'avatar.png' } }
					}
				]
			}
		});
		const card = await profileCard('alice');
		expect(h.getEntry).toHaveBeenCalledWith('content', '/profiles/alice', 'profile', {
			attachments: true
		});
		expect(card?.profile).toEqual({
			shortname: 'alice',
			displayname: 'Alice',
			bio: 'hi',
			locale: 'en',
			avatar: expect.stringMatching(/^avatar\.png/),
			show_online: true,
			signature: ''
		});
		expect(card?.since).toEqual(new Date(2026, 10, 17, 8, 57, 47, 306));
	});

	it('shares the one read of the memoized profile', async () => {
		h.getEntry.mockResolvedValue({
			shortname: 'profile',
			created_at: '2026-11-17T08:57:47.306212',
			payload: { body: { displayname: 'Alice' } }
		});
		const [p, card] = await Promise.all([getProfile('alice'), profileCard('alice')]);
		expect(card?.profile).toEqual(p);
		expect(card?.since).toEqual(new Date(2026, 10, 17, 8, 57, 47, 306));
		await profileCard('alice');
		expect(h.getEntry).toHaveBeenCalledTimes(1);
	});

	it('sends nothing after primeProfiles read the user', async () => {
		h.query.mockResolvedValue({
			records: [
				{
					resource_type: 'content',
					shortname: 'profile',
					subpath: 'profiles/alice',
					attributes: {
						created_at: '2026-11-02T09:00:00.000000',
						payload: { body: { displayname: 'Alice', bio: 'hi', locale: 'ar' } }
					}
				}
			],
			total: 1
		});
		await primeProfiles(['alice']);
		const card = await profileCard('alice');
		expect(card).toEqual({
			profile: {
				shortname: 'alice',
				displayname: 'Alice',
				bio: 'hi',
				locale: 'ar',
				avatar: null,
				show_online: true,
				signature: ''
			},
			since: new Date(2026, 10, 2, 9, 0, 0, 0)
		});
		expect(h.getEntry).not.toHaveBeenCalled();
	});

	it('is null for a missing profile or a malformed name', async () => {
		h.getEntry.mockResolvedValue(null);
		expect(await profileCard('ghost')).toBeNull();
		h.getEntry.mockClear();
		expect(await profileCard('../x')).toBeNull();
		expect(h.getEntry).not.toHaveBeenCalled();
	});
});
