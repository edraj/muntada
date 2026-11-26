import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxItem } from './notifications';

const h = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	patch: vi.fn(),
	invalidateEveryTab: vi.fn()
}));
vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<typeof import('$lib/dmart/client')>()),
	getEntry: h.getEntry,
	create: h.create,
	patch: h.patch
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidateEveryTab: h.invalidateEveryTab }));

import { DmartError } from '$lib/dmart/client';
import type { Thread, TierKey } from '$lib/model/types';
import {
	NO_LIST_MUTES,
	SEARCH_MAX,
	fetchMutes,
	hidesAlert,
	hidesThread,
	listMutes,
	listMutesKey,
	muteClauses,
	mutedScope,
	replyMuteClauses,
	saveMutes,
	setIgnored,
	setMutedCategory,
	toMuteList,
	unmutedScopes,
	withMuteClauses
} from './mutes';

const cats: Record<string, { key: string; tier: TierKey }> = {
	general: { key: 'general', tier: 'pub' },
	quiet: { key: 'quiet', tier: 'mem' },
	نقاش: { key: 'نقاش', tier: 'pub' }
};
const categoryOf = (key: string) => cats[key];

const thread = (owner: string, subpath = '/c/pub/general'): Thread =>
	({
		owner,
		category: subpath.split('/')[3],
		ref: { subpath, shortname: 't1' }
	}) as Thread;

const alert = (o: Partial<InboxItem> = {}): InboxItem => ({
	shortname: 'n1',
	kind: 'reply',
	actor: 'bob',
	target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
	excerpt: '',
	read: false,
	createdAt: new Date(0),
	action: null,
	...o
});

/** Strings a stored list may hold that must never reach a search. */
const UNSAFE = [
	'',
	'bob carol',
	'a|b',
	'x)',
	'@owner_shortname:*',
	'-@payload.body.deleted:true',
	'"q"',
	"o'neil",
	'semi;colon',
	'../etc',
	'a'.repeat(65)
];

beforeEach(() => {
	vi.resetAllMocks();
});

describe('the mute list', () => {
	it('reads a stored body: distinct non-empty strings, anything else dropped', () => {
		expect(toMuteList({ members: ['bob', 'bob', '', 3, null, 'carol'], categories: 'x' })).toEqual({
			members: ['bob', 'carol'],
			categories: []
		});
		expect(toMuteList(null)).toEqual({ members: [], categories: [] });
		expect(toMuteList([])).toEqual({ members: [], categories: [] });
	});

	it('ignores and mutes once, and undoes either', () => {
		const m = setIgnored({ members: ['bob'], categories: [] }, 'carol', true);
		expect(m).toEqual({ members: ['bob', 'carol'], categories: [] });
		expect(setIgnored(m, 'carol', true)).toEqual(m);
		expect(setIgnored(m, 'bob', false)).toEqual({ members: ['carol'], categories: [] });
		const c = setMutedCategory(m, 'quiet', true);
		expect(c.categories).toEqual(['quiet']);
		expect(setMutedCategory(c, 'quiet', false).categories).toEqual([]);
		// the list it was given is left as it was
		expect(m.categories).toEqual([]);
	});
});

describe('listMutes', () => {
	it('keeps shortnames only, never the reader, and the categories the forum still has', () => {
		const lm = listMutes(
			{ members: ['bob', 'me', ...UNSAFE], categories: ['quiet', 'gone', 'a|b', 'نقاش'] },
			categoryOf,
			{ me: 'me' }
		);
		expect(lm.members).toEqual(['bob']);
		expect(lm.categories).toEqual([
			{ tier: 'mem', key: 'quiet' },
			{ tier: 'pub', key: 'نقاش' }
		]);
	});

	it('leaves the categories out for a category page, and is the empty value when nothing is left', () => {
		const m = { members: ['bob'], categories: ['quiet'] };
		expect(listMutes(m, categoryOf, { categories: false })).toEqual({
			members: ['bob'],
			categories: []
		});
		expect(listMutes({ members: ['me'], categories: [] }, categoryOf, { me: 'me' })).toBe(
			NO_LIST_MUTES
		);
	});
});

describe('muteClauses (the only way mutes reach a search string)', () => {
	it('is empty for nothing to leave out, so a search is sent as it was', () => {
		expect(muteClauses(NO_LIST_MUTES)).toBe('');
		expect(withMuteClauses('@a:b', NO_LIST_MUTES)).toBe('@a:b');
	});

	it('negates the ignored owners in one clause and each muted category by its folder', () => {
		const clauses = muteClauses({
			members: ['bob', 'carol'],
			categories: [
				{ tier: 'mem', key: 'quiet' },
				{ tier: 'pub', key: 'نقاش' }
			]
		});
		expect(clauses).toBe(
			'-@owner_shortname:bob|carol -@subpath:/c/mem/quiet -@subpath:/c/pub/نقاش'
		);
		expect(withMuteClauses('@x:y', { members: ['bob'], categories: [] })).toBe(
			'@x:y -@owner_shortname:bob'
		);
	});

	it('never lets an unsafe name or an unknown tier through, even when handed one directly', () => {
		const clauses = muteClauses({
			members: [...UNSAFE, 'ok_1'],
			categories: [
				...UNSAFE.map((key) => ({ tier: 'pub' as TierKey, key })),
				{ tier: 'nope' as TierKey, key: 'fine' },
				{ tier: 'pub', key: 'fine' }
			]
		});
		expect(clauses).toBe('-@owner_shortname:ok_1 -@subpath:/c/pub/fine');
		for (const bad of UNSAFE.filter(Boolean)) expect(clauses).not.toContain(bad);
		// nothing safe at all: no bare `-@owner_shortname:` that would match every owner
		expect(muteClauses({ members: UNSAFE, categories: [] })).toBe('');
	});

	it('leaves muted categories’ replies out by their threads’ paths, never by a key with `_`', () => {
		expect(
			replyMuteClauses({
				members: ['bob'],
				categories: [
					{ tier: 'mem', key: 'quiet' },
					// `_` is any one character to dmart's ILIKE: it would reach `myXcat` too
					{ tier: 'pub', key: 'my_cat' },
					{ tier: 'pub', key: 'a|b' },
					{ tier: 'nope' as TierKey, key: 'fine' }
				]
			})
		).toBe('-@subpath:/c/mem/quiet/*');
		expect(replyMuteClauses({ members: ['bob'], categories: [] })).toBe('');
	});

	it('carries at most SEARCH_MAX names of each kind', () => {
		const members = Array.from({ length: SEARCH_MAX + 5 }, (_, i) => `u${i}`);
		const categories = members.map((key) => ({ tier: 'pub' as TierKey, key }));
		const clauses = muteClauses({ members, categories });
		expect(clauses.match(/-@owner_shortname:(\S+)/)![1].split('|')).toHaveLength(SEARCH_MAX);
		expect(clauses.match(/-@subpath:/g)).toHaveLength(SEARCH_MAX);
	});
});

describe('the filters', () => {
	const lm = { members: ['carol'], categories: [{ tier: 'mem' as TierKey, key: 'quiet' }] };

	it('hide a thread by its owner or its category', () => {
		expect(hidesThread(lm, thread('carol'))).toBe(true);
		expect(hidesThread(lm, thread('bob', '/c/mem/quiet'))).toBe(true);
		// a muted category part-way through a tier move is still muted
		expect(hidesThread(lm, thread('bob', '/c/pub/quiet'))).toBe(true);
		expect(hidesThread(lm, thread('bob'))).toBe(false);
		expect(hidesThread(NO_LIST_MUTES, thread('carol'))).toBe(false);
	});

	it('leave out a muted category scope as a whole, never a tier', () => {
		expect(mutedScope(lm, '/c/mem/quiet')).toBe(true);
		expect(mutedScope(lm, '/c/mem')).toBe(false);
		expect(unmutedScopes(lm, ['/c/pub', '/c/mem', '/c/mem/quiet'])).toEqual(['/c/pub', '/c/mem']);
	});

	it('hide an alert from an ignored actor or about a muted category, never a moderation alert', () => {
		const m = { members: ['carol'], categories: ['quiet'] };
		expect(hidesAlert(m, alert({ actor: 'carol' }))).toBe(true);
		expect(hidesAlert(m, alert({ kind: 'mention', actor: 'carol' }))).toBe(true);
		expect(hidesAlert(m, alert({ kind: 'follow_reply', actor: 'carol' }))).toBe(true);
		expect(hidesAlert(m, alert({ target: { subpath: '/c/mem/quiet', shortname: 't9' } }))).toBe(
			true
		);
		expect(hidesAlert(m, alert({ target: { subpath: '/c/mem/quiet/t9', shortname: 'r1' } }))).toBe(
			true
		);
		expect(hidesAlert(m, alert())).toBe(false);
		expect(
			hidesAlert(
				m,
				alert({
					kind: 'moderation',
					action: 'locked',
					actor: 'carol',
					target: { subpath: '/c/mem/quiet', shortname: 't9' }
				})
			)
		).toBe(false);
		// a duplicate mark on the member's own thread is a moderation notice too
		expect(
			hidesAlert(
				m,
				alert({
					kind: 'duplicate',
					actor: 'carol',
					target: { subpath: '/c/mem/quiet', shortname: 't9' }
				})
			)
		).toBe(false);
	});

	it('name a list’s mutes the same whatever their order', () => {
		expect(listMutesKey(NO_LIST_MUTES)).toBe('');
		const a = listMutesKey({
			members: ['b', 'a'],
			categories: [
				{ tier: 'pub', key: 'y' },
				{ tier: 'pub', key: 'x' }
			]
		});
		const b = listMutesKey({
			members: ['a', 'b'],
			categories: [
				{ tier: 'pub', key: 'x' },
				{ tier: 'pub', key: 'y' }
			]
		});
		expect(a).toBe(b);
		expect(a).not.toBe(listMutesKey({ members: ['a', 'b'], categories: [] }));
	});
});

describe('reading and saving', () => {
	it('reads the record; a missing one, or one the forum is not updated for, is no mutes', async () => {
		h.getEntry.mockResolvedValueOnce({ payload: { body: { members: ['bob'], categories: [] } } });
		expect(await fetchMutes('alice')).toEqual({
			list: { members: ['bob'], categories: [] },
			exists: true
		});
		expect(h.getEntry).toHaveBeenCalledWith('content', '/prefs/alice', 'mutes');

		h.getEntry.mockResolvedValueOnce(null);
		expect(await fetchMutes('alice')).toMatchObject({ exists: false, list: { members: [] } });

		h.getEntry.mockRejectedValueOnce(new DmartError('no access', 401, 'request', 401));
		expect(await fetchMutes('alice')).toMatchObject({ exists: false, list: { members: [] } });

		h.getEntry.mockRejectedValueOnce(new DmartError('down', 0, 'request', 500));
		await expect(fetchMutes('alice')).rejects.toThrow('down');

		// a name that is no shortname is never asked for
		h.getEntry.mockClear();
		expect((await fetchMutes('a b')).exists).toBe(false);
		expect(h.getEntry).not.toHaveBeenCalled();
	});

	it('creates the record the first time, sending both lists whole', async () => {
		await saveMutes('alice', { members: ['bob'], categories: [] }, false);
		expect(h.create).toHaveBeenCalledWith('content', '/prefs/alice', 'mutes', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'mute_list',
				body: { members: ['bob'], categories: [] }
			}
		});
		expect(h.patch).not.toHaveBeenCalled();
		expect(h.invalidateEveryTab).toHaveBeenCalledWith('/prefs/alice');
	});

	it('updates it later (an emptied list is sent empty), falling back either way', async () => {
		await saveMutes('alice', { members: [], categories: ['quiet'] }, true);
		expect(h.patch).toHaveBeenCalledWith('content', '/prefs/alice', 'mutes', {
			payload: { content_type: 'json', body: { members: [], categories: ['quiet'] } }
		});
		expect(h.create).not.toHaveBeenCalled();

		// made in another tab meanwhile: update it
		h.create.mockRejectedValueOnce(new DmartError('Shortname already exists', 400, 'request', 400));
		await saveMutes('alice', { members: ['bob'], categories: [] }, false);
		expect(h.patch).toHaveBeenCalledTimes(2);

		// deleted meanwhile: make it again
		h.patch.mockRejectedValueOnce(new DmartError('not found', 220, 'request', 404));
		await saveMutes('alice', { members: ['bob'], categories: [] }, true);
		expect(h.create).toHaveBeenCalledTimes(2);
	});

	it('passes a refusal on (the forum may need an update)', async () => {
		h.create.mockRejectedValueOnce(new DmartError('no create access', 401, 'request', 401));
		await expect(saveMutes('alice', { members: ['bob'], categories: [] }, false)).rejects.toThrow(
			'no create access'
		);
		expect(h.invalidateEveryTab).not.toHaveBeenCalled();
	});
});
