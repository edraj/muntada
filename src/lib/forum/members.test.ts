import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ query: h.query }));

import { isMemberSort, memberSearch, membersPage, nameWords } from './members';

beforeEach(() => vi.clearAllMocks());

const profileRec = (user: string, displayname: string, avatar = false) => ({
	resource_type: 'content',
	shortname: 'profile',
	subpath: `profiles/${user}`,
	uuid: user,
	attributes: {
		owner_shortname: user,
		created_at: '2026-11-02T10:00:00.000000',
		payload: { content_type: 'json', schema_shortname: 'profile', body: { displayname } }
	},
	// a query record carries its attachments beside its attributes
	...(avatar
		? {
				attachments: {
					media: [{ shortname: 'avatar', attributes: { payload: { body: 'avatar.png' } } }]
				}
			}
		: {})
});

describe('nameWords', () => {
	it('keeps letters, marks, digits and _ only, four words at most', () => {
		expect(nameWords('  Zainab   Ali ')).toEqual(['Zainab', 'Ali']);
		expect(nameWords('@x:(y)|"z"* -w')).toEqual(['x', 'y', 'z', 'w']);
		expect(nameWords('سارة أحمد')).toEqual(['سارة', 'أحمد']);
		expect(nameWords('a b c d e')).toEqual(['a', 'b', 'c', 'd']);
		expect(nameWords('e2e_bob')).toEqual(['e2e_bob']);
		expect(nameWords(' *** ')).toEqual([]);
	});
});

describe('memberSearch', () => {
	it('asks every word of the display name or the username', () => {
		expect(memberSearch('')).toBe('');
		expect(memberSearch('ali')).toBe(
			'(@payload.body.displayname:*ali* or @subpath:/profiles/*ali*)'
		);
		expect(memberSearch('za ali')).toBe(
			'(@payload.body.displayname:*za* or @subpath:/profiles/*za*) (@payload.body.displayname:*ali* or @subpath:/profiles/*ali*)'
		);
	});
});

describe('isMemberSort', () => {
	it('knows the three sorts', () => {
		for (const s of ['newest', 'oldest', 'name']) expect(isMemberSort(s)).toBe(true);
		for (const s of ['posts', '', null, 3]) expect(isMemberSort(s)).toBe(false);
	});
});

describe('membersPage', () => {
	it('reads one page of profiles, sorted, with the total, the avatar and the join date', async () => {
		h.query.mockResolvedValue({
			records: [profileRec('zainab', 'Zainab Ali', true), profileRec('bob', 'Bob')],
			total: 7
		});
		const p = await membersPage({ sort: 'name', text: 'ali', offset: 30 });
		expect(p.total).toBe(7);
		expect(p.rows.map((r) => [r.user, r.profile.displayname, r.profile.avatar])).toEqual([
			['zainab', 'Zainab Ali', 'avatar.png'],
			['bob', 'Bob', null]
		]);
		expect(p.rows[0].joined).toBeInstanceOf(Date);
		expect(h.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/profiles',
				filter_schema_names: ['profile'],
				// the unlisted profiles (banned, server accounts) are left out by the query itself
				search:
					'(@payload.body.displayname:*ali* or @subpath:/profiles/*ali*) -@tags:unlisted -@is_active:false',
				sort_by: 'payload.body.displayname',
				sort_type: 'ascending',
				retrieve_total: true,
				retrieve_attachments: true,
				limit: 30,
				offset: 30
			})
		);
	});

	it('sorts by when the profile was made, newest or oldest first, with no name search', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		await membersPage({ sort: 'newest' });
		expect(h.query.mock.calls[0][0]).toMatchObject({
			sort_by: 'created_at',
			sort_type: 'descending',
			offset: 0
		});
		// no name typed: only the unlisted ones are left out
		expect(h.query.mock.calls[0][0].search).toBe('-@tags:unlisted -@is_active:false');
		await membersPage({ sort: 'oldest', text: '   ' });
		expect(h.query.mock.calls[1][0]).toMatchObject({
			sort_by: 'created_at',
			sort_type: 'ascending',
			search: '-@tags:unlisted -@is_active:false'
		});
	});

	it('leaves out a record that is not a profile entry', async () => {
		h.query.mockResolvedValue({
			records: [{ ...profileRec('x', 'X'), shortname: 'avatar' }],
			total: 1
		});
		expect((await membersPage({ sort: 'newest' })).rows).toEqual([]);
	});
});
