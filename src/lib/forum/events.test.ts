import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResponseRecord } from '$lib/dmart/client';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	query: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	remove: vi.fn()
}));
vi.mock('$lib/dmart/client', () => ({
	query: h.query,
	create: h.create,
	update: h.update,
	remove: h.remove
}));

import {
	answers,
	clearRsvp,
	eventsPage,
	eventsSearch,
	rsvpClosed,
	rsvpCounts,
	rsvpShortname,
	setRsvp,
	toRsvp,
	type Rsvp
} from './events';

const NOW = Date.UTC(2026, 11, 3, 12);
const DAY = 86_400_000;

const rsvpRec = (shortname: string, owner: string, rsvp: unknown, at = '2026-12-01T10:00:00') =>
	({
		resource_type: 'json',
		shortname,
		subpath: 'c/pub/general/t1',
		attributes: { owner_shortname: owner, updated_at: at, payload: { body: { rsvp } } }
	}) as unknown as ResponseRecord;

const thread = (o: { start?: number; end?: number | null; locked?: boolean } = {}): Thread =>
	({
		uuid: 'u1',
		ref: { subpath: '/c/pub/general', shortname: 't1' },
		shortname: 't1',
		category: 'general',
		owner: 'ann',
		body: {
			title: 'Supper',
			locked: o.locked ?? false,
			deleted: false,
			event: {
				start: o.start ?? Date.now() + DAY,
				end: o.end ?? null,
				tz: 'UTC',
				location: '',
				link: null,
				until: o.end ?? (o.start ?? Date.now() + DAY) + 3_600_000
			}
		}
	}) as unknown as Thread;

const eventRec = (n: string, start: number, cat = 'general', end: number | null = null) =>
	({
		resource_type: 'content',
		shortname: n,
		subpath: `c/pub/${cat}`,
		uuid: n,
		attributes: {
			owner_shortname: 'ann',
			created_at: '2026-11-01T09:00:00',
			payload: {
				schema_shortname: 'thread_discussion',
				body: { title: `T ${n}`, body: '', event: { start, end, tz: 'UTC' } }
			}
		}
	}) as unknown as ResponseRecord;

beforeEach(() => {
	vi.clearAllMocks();
	h.remove.mockResolvedValue(undefined);
	h.create.mockResolvedValue({});
	h.update.mockResolvedValue(undefined);
});

describe('toRsvp', () => {
	it('reads an RSVP record, its owner being dmart’s', () => {
		expect(toRsvp(rsvpRec('rsvp_abc', 'bob', 'going'))).toMatchObject({
			shortname: 'rsvp_abc',
			owner: 'bob',
			answer: 'going'
		});
	});
	it('leaves out votes, other names, unknown answers and records without an owner', () => {
		expect(toRsvp(rsvpRec('vote_bob', 'bob', 'going'))).toBeNull();
		expect(toRsvp(rsvpRec('rsvp_abc', 'bob', 'yes'))).toBeNull();
		expect(toRsvp(rsvpRec('rsvp_abc', '', 'going'))).toBeNull();
		expect(
			toRsvp({ ...rsvpRec('rsvp_abc', 'bob', 'no'), resource_type: 'reaction' } as never)
		).toBeNull();
	});
});

describe('answers and counts', () => {
	const list: Rsvp[] = [
		{ shortname: 'rsvp_a', owner: 'bob', answer: 'going', at: 1 },
		{ shortname: 'rsvp_b', owner: 'bob', answer: 'maybe', at: 5 },
		{ shortname: 'rsvp_c', owner: 'cy', answer: 'no', at: 2 },
		{ shortname: 'rsvp_d', owner: 'dee', answer: 'going', at: 3 }
	];
	it('keeps each member’s newest record', () => {
		expect(answers(list).map((r) => [r.owner, r.answer])).toEqual([
			['cy', 'no'],
			['dee', 'going'],
			['bob', 'maybe']
		]);
	});
	it('counts one answer per member', () => {
		expect(rsvpCounts(list)).toEqual({ going: 1, maybe: 1, no: 1 });
		expect(rsvpCounts([])).toEqual({ going: 0, maybe: 0, no: 0 });
	});
	it('names a new record at random, as a shortname dmart takes', () => {
		const a = rsvpShortname();
		expect(a).toMatch(/^rsvp_[a-z0-9]{16}$/);
		expect(rsvpShortname()).not.toBe(a);
	});
});

describe('rsvpClosed', () => {
	it('closes on a locked thread and after the event, not before', () => {
		expect(rsvpClosed(thread())).toBe(false);
		expect(rsvpClosed(thread({ locked: true }))).toBe(true);
		expect(rsvpClosed(thread({ start: Date.now() - 2 * DAY }))).toBe(true);
	});
});

describe('setRsvp and clearRsvp', () => {
	const at = '/c/pub/general/t1';
	it('makes a record when the member has none', async () => {
		await setRsvp(thread(), 'bob', 'going', []);
		expect(h.create).toHaveBeenCalledWith(
			'json',
			at,
			expect.stringMatching(/^rsvp_/),
			expect.objectContaining({ payload: { content_type: 'json', body: { rsvp: 'going' } } })
		);
		expect(h.update).not.toHaveBeenCalled();
	});
	it('makes a new record, then removes every older one of the member’s, never an update', async () => {
		const all: Rsvp[] = [
			{ shortname: 'rsvp_old', owner: 'bob', answer: 'going', at: 1 },
			{ shortname: 'rsvp_new', owner: 'bob', answer: 'no', at: 2 },
			{ shortname: 'rsvp_cy', owner: 'cy', answer: 'going', at: 3 }
		];
		const order: string[] = [];
		h.create.mockImplementation(async () => void order.push('create'));
		h.remove.mockImplementation(async (_t: string, _a: string, name: string) => {
			order.push(`remove ${name}`);
		});
		await setRsvp(thread(), 'bob', 'maybe', all);
		expect(h.create).toHaveBeenCalledWith(
			'json',
			at,
			expect.stringMatching(/^rsvp_/),
			expect.objectContaining({ payload: { content_type: 'json', body: { rsvp: 'maybe' } } })
		);
		expect(order).toEqual(['create', 'remove rsvp_old', 'remove rsvp_new']);
		expect(h.update).not.toHaveBeenCalled();
	});
	it('refuses once closed, and clears every record of the member only', async () => {
		await expect(setRsvp(thread({ locked: true }), 'bob', 'going', [])).rejects.toThrow();
		await clearRsvp(thread(), 'bob', [
			{ shortname: 'rsvp_1', owner: 'bob', answer: 'going', at: 1 },
			{ shortname: 'rsvp_2', owner: 'cy', answer: 'going', at: 1 }
		]);
		expect(h.remove.mock.calls).toEqual([['json', at, 'rsvp_1']]);
	});
});

describe('the /events lists', () => {
	it('asks for the upcoming or past ones with epoch-ms bounds on until', () => {
		expect(eventsSearch('upcoming', NOW)).toBe(
			`@payload.body.event.until:[${NOW} 32503679999000] @payload.schema_shortname:thread_* -@payload.body.deleted:true`
		);
		expect(eventsSearch('past', NOW)).toBe(
			`@payload.body.event.until:[0 ${NOW - 1}] @payload.schema_shortname:thread_* -@payload.body.deleted:true`
		);
	});

	it('merges the scopes soonest first and pages them', async () => {
		h.query.mockImplementation(async (q: { subpath: string }) => ({
			records:
				q.subpath === '/c/pub'
					? [eventRec('a', NOW + 1 * DAY), eventRec('c', NOW + 3 * DAY)]
					: [eventRec('b', NOW + 2 * DAY, 'lounge'), eventRec('d', NOW + 4 * DAY, 'lounge')]
		}));
		const p = await eventsPage(['/c/pub', '/c/mem'], { tab: 'upcoming', limit: 3, now: NOW });
		expect(p.items.map((t) => t.shortname)).toEqual(['a', 'b', 'c']);
		expect(p.next).toBe(3);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			sort_by: 'payload.body.event.start',
			sort_type: 'ascending',
			limit: 4,
			offset: 0
		});
		const second = await eventsPage(['/c/pub', '/c/mem'], {
			tab: 'upcoming',
			offset: 3,
			limit: 3,
			now: NOW
		});
		expect(second.items.map((t) => t.shortname)).toEqual(['d']);
		expect(second.next).toBeNull();
	});

	it('lists past ones latest first, and only those that read as ended', async () => {
		h.query.mockResolvedValue({
			records: [
				eventRec('old', NOW - 10 * DAY),
				eventRec('recent', NOW - 2 * DAY),
				eventRec('soon', NOW + DAY)
			]
		});
		const p = await eventsPage(['/c/pub'], { tab: 'past', now: NOW });
		expect(p.items.map((t) => t.shortname)).toEqual(['recent', 'old']);
		expect(h.query.mock.calls[0][0]).toMatchObject({ sort_type: 'descending' });
	});

	it('asks nothing without a scope', async () => {
		expect(await eventsPage([], { tab: 'upcoming' })).toEqual({ items: [], next: null });
		expect(h.query).not.toHaveBeenCalled();
	});
});
