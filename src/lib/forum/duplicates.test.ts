// Whether duplicate marks show: only once the forum has the marker, read only for a mark.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	state: undefined as string | undefined,
	reads: [] as string[]
}));
const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	query: vi.fn(),
	update: vi.fn()
}));
vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	...c
}));
vi.mock('$lib/state/cache.svelte', async (actual) => ({
	...(await actual<typeof import('$lib/state/cache.svelte')>()),
	cached: (key: string) => {
		h.reads.push(key);
		return { data: h.state };
	}
}));

import { duplicatesStateFor, settleMarksAfterMove } from './duplicates';
import type { Thread, TierKey } from '$lib/model/types';

const t = (marked: boolean) =>
	({
		body: marked ? { duplicate_of: { category: 'general', shortname: 'o1', title: 'O' } } : {}
	}) as unknown as Thread;

beforeEach(() => {
	h.state = undefined;
	h.reads = [];
	vi.resetAllMocks();
	c.update.mockResolvedValue(undefined);
});

describe('duplicate marks', () => {
	it('show by the forum’s marker', () => {
		h.state = 'ready';
		expect(duplicatesStateFor([t(false), t(true)])?.data).toBe('ready');
		h.state = 'needs_update';
		expect(duplicatesStateFor([t(true)])?.data).toBe('needs_update');
	});

	it('cost no read where no thread carries one', () => {
		h.state = 'ready';
		expect(duplicatesStateFor([t(false), t(false)])).toBeNull();
		expect(duplicatesStateFor([])).toBeNull();
		expect(h.reads).toEqual([]);
		duplicatesStateFor([t(true)]);
		expect(h.reads).toEqual(['duplicates:state']);
	});
});

describe('a move', () => {
	const SCOPES = ['/c/pub', '/c/mem', '/c/staff'];
	const TIERS: Record<string, TierKey> = { general: 'pub', lounge: 'mem', team: 'staff' };
	const stored = new Map<string, Record<string, unknown>>();
	const entry = (at: string) => {
		const body = stored.get(at);
		return body
			? { is_active: true, payload: { schema_shortname: 'thread_discussion', body } }
			: null;
	};
	const record = (at: string) => ({
		resource_type: 'content',
		subpath: at.slice(0, at.lastIndexOf('/')),
		shortname: at.slice(at.lastIndexOf('/') + 1),
		uuid: 'u',
		attributes: {
			owner_shortname: 'ann',
			created_at: '2026-12-01T00:00:00',
			payload: { schema_shortname: 'thread_discussion', body: stored.get(at) }
		}
	});
	const thread = (category: string, shortname: string, body: Record<string, unknown> = {}) =>
		({
			ref: { subpath: `/c/${TIERS[category]}/${category}`, shortname },
			shortname,
			category,
			tier: TIERS[category],
			postType: 'discussion',
			body: { title: shortname, deleted: false, locked: false, ...body }
		}) as unknown as Thread;
	const mark = (category: string, shortname: string) => ({ category, shortname, title: 'Orig' });

	beforeEach(() => {
		stored.clear();
		c.getEntry.mockImplementation(async (_rt: string, sp: string, sn: string) => {
			if (sp === '/categories') return { payload: { body: { tier: TIERS[sn] } } };
			return entry(`${sp}/${sn}`);
		});
		// dmart's update drops a key sent as null
		c.update.mockImplementation(
			async (_rt: string, sp: string, sn: string, a: { payload: { body: object } }) => {
				const body = Object.fromEntries(
					Object.entries(a.payload.body).filter(([, v]) => v !== null)
				);
				stored.set(`${sp}/${sn}`, body);
			}
		);
	});

	it('takes off a mark the duplicate may no longer have where it went, and its lock', async () => {
		// moved from members-only to public, its original stays members-only: it must go
		const body = {
			title: 'Dup',
			locked: true,
			duplicate_of: mark('lounge', 'o1'),
			duplicate_locked: true
		};
		stored.set('/c/pub/general/d1', body);
		c.query.mockResolvedValue({ records: [], total: 0 });
		await settleMarksAfterMove(thread('general', 'd1', body), 'lounge', SCOPES);
		expect(stored.get('/c/pub/general/d1')).toEqual({ fields: {}, title: 'Dup', locked: false });
		// within what its readers read: kept
		c.update.mockClear();
		const ok = { title: 'Dup', locked: true, duplicate_of: mark('general', 'o1') };
		stored.set('/c/mem/lounge/d2', ok);
		await settleMarksAfterMove(thread('lounge', 'd2', ok), 'general', SCOPES);
		expect(c.update).not.toHaveBeenCalled();
	});

	it('points the duplicates of a moved original at its new category, or unmarks them', async () => {
		stored.set('/c/mem/lounge/d1', {
			title: 'A',
			locked: true,
			duplicate_of: mark('general', 'o1'),
			duplicate_locked: true
		});
		stored.set('/c/pub/general/d2', {
			title: 'B',
			locked: true,
			duplicate_of: mark('general', 'o1')
		});
		stored.set('/c/pub/general/d3', {
			title: 'C',
			locked: true,
			duplicate_of: mark('other', 'o1')
		});
		c.query.mockResolvedValue({
			records: ['/c/mem/lounge/d1', '/c/pub/general/d2', '/c/pub/general/d3'].map(record),
			total: 3
		});
		// the original went from public `general` to members-only `lounge`
		await settleMarksAfterMove(thread('lounge', 'o1'), 'general', SCOPES);
		// one query per readable scope
		expect(c.query.mock.calls.map((x) => x[0].subpath)).toEqual(SCOPES);
		const q = c.query.mock.calls[0][0];
		expect(q.search).toBe(
			'@payload.body.duplicate_of.category:general @payload.body.duplicate_of.shortname:o1'
		);
		// a members-only duplicate still may point at it, in its new place
		expect(stored.get('/c/mem/lounge/d1')).toMatchObject({
			duplicate_of: mark('lounge', 'o1'),
			duplicate_locked: true,
			locked: true
		});
		// a public one may not: the mark goes, the lock staff made stays
		const d2 = stored.get('/c/pub/general/d2')!;
		expect(d2.duplicate_of).toBeUndefined();
		expect(d2.locked).toBe(true);
		// one pointing at another thread of that name is left alone
		expect(stored.get('/c/pub/general/d3')!.duplicate_of).toEqual(mark('other', 'o1'));
	});

	it('never fails for a write it can’t make', async () => {
		stored.set('/c/pub/general/d2', { title: 'B', duplicate_of: mark('general', 'o1') });
		c.query.mockResolvedValue({ records: [record('/c/pub/general/d2')], total: 1 });
		c.update.mockRejectedValue(new Error('no access'));
		await expect(
			settleMarksAfterMove(thread('team', 'o1'), 'general', SCOPES)
		).resolves.toBeUndefined();
	});
});
