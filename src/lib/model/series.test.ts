import { describe, expect, it } from 'vitest';
import {
	SERIES_PARTS_MAX,
	cleanTitle,
	hasPart,
	hasRoom,
	liveParts,
	movePart,
	partOf,
	seriesTag,
	seriesTags,
	seriesView,
	titleProblem,
	toSeries,
	withPart,
	type Series,
	type SeriesPart
} from './series';
import type { Thread } from './types';

const uuid = (n: number) => `0000000${n}-89ab-cdef-0123-456789abcdef`;
const key = (n: number) => `0000000${n}89abcdef0123456789abcdef`;

function thread(
	n: number,
	o: { owner?: string; deleted?: boolean; category?: string } = {}
): Thread {
	const category = o.category ?? 'general';
	return {
		uuid: uuid(n),
		ref: { subpath: `/c/pub/${category}`, shortname: `t${n}` },
		shortname: `t${n}`,
		tier: 'pub',
		category,
		postType: 'discussion',
		owner: o.owner ?? 'ann',
		createdAt: new Date(0),
		updatedAt: new Date(0),
		body: {
			title: `Thread ${n}`,
			body: '',
			tags: [],
			pinned: false,
			locked: false,
			deleted: o.deleted ?? false,
			accepted_reply: null,
			poll: null,
			event: null,
			fields: {},
			edited_at: null,
			revisions: []
		}
	} as Thread;
}

const part = (n: number, category = 'general'): SeriesPart => ({
	category,
	shortname: `t${n}`,
	uuid: uuid(n)
});

const series = (parts: SeriesPart[], author = 'ann'): Series => ({
	author,
	shortname: 's1',
	title: 'A guide',
	parts,
	updatedAt: new Date(0)
});

const found = (...ts: Thread[]) => new Map(ts.map((t) => [t.uuid.replace(/-/g, ''), t]));

describe('series tags', () => {
	it('tags each part by its thread key, once, in order', () => {
		expect(seriesTag(key(1))).toBe(`s_${key(1)}`);
		expect(seriesTags([part(2), part(1), part(2)])).toEqual([`s_${key(2)}`, `s_${key(1)}`]);
		expect(seriesTags([{ category: 'general', shortname: 'x', uuid: '' }])).toEqual([]);
	});
	it('a part is a thread’s category, shortname and uuid', () => {
		expect(partOf(thread(1))).toEqual(part(1));
	});
});

describe('titles', () => {
	it('are trimmed, their white space made one space, 1 to 120 characters', () => {
		expect(cleanTitle('  A  guide\n in   parts ')).toBe('A guide in parts');
		expect(titleProblem('   ')).toBe('empty');
		expect(titleProblem('x'.repeat(120))).toBeNull();
		expect(titleProblem('x'.repeat(121))).toBe('too_long');
		// characters, not UTF-16 units
		expect(titleProblem('😀'.repeat(120))).toBeNull();
	});
});

describe('toSeries', () => {
	const rec = (over: Record<string, unknown> = {}, body: Record<string, unknown> = {}) => ({
		shortname: 's1',
		subpath: '/series/ann',
		attributes: {
			updated_at: '2026-12-10T10:00:00',
			payload: {
				schema_shortname: 'series',
				body: { title: ' A guide ', parts: [part(1), part(2)], ...body }
			}
		},
		...over
	});
	it('reads a series in a member’s folder', () => {
		expect(toSeries(rec())).toMatchObject({
			author: 'ann',
			shortname: 's1',
			title: 'A guide',
			parts: [part(1), part(2)]
		});
		expect(toSeries(rec({ subpath: 'series/ann' }))?.author).toBe('ann');
	});
	it('is null outside a member’s folder, with another schema or without a title', () => {
		expect(toSeries(rec({ subpath: '/series' }))).toBeNull();
		expect(toSeries(rec({ subpath: '/series/ann/x' }))).toBeNull();
		expect(toSeries(rec({ subpath: '/saved/ann' }))).toBeNull();
		expect(
			toSeries({ ...rec(), attributes: { payload: { schema_shortname: 'x', body: {} } } })
		).toBeNull();
		expect(toSeries(rec({}, { title: '  ' }))).toBeNull();
		expect(toSeries(null)).toBeNull();
	});
	it('drops broken parts and a thread named twice', () => {
		const s = toSeries(
			rec(
				{},
				{
					parts: [
						part(1),
						{ category: 'general', shortname: 't9' },
						{ category: 'a b', shortname: 't8', uuid: uuid(8) },
						'x',
						part(1),
						part(2)
					]
				}
			)
		);
		expect(s?.parts).toEqual([part(1), part(2)]);
	});
});

describe('editing parts', () => {
	it('adds a thread at the end, once, while there is room', () => {
		expect(withPart([part(1)], part(2))).toEqual([part(1), part(2)]);
		expect(withPart([part(1), part(2)], part(1))).toEqual([part(1), part(2)]);
		const full = Array.from({ length: SERIES_PARTS_MAX }, (_, i) => ({
			...part(1),
			uuid: `${String(i).padStart(8, '0')}-89ab-cdef-0123-456789abcdef`
		}));
		expect(hasRoom(series(full))).toBe(false);
		expect(withPart(full, part(2))).toHaveLength(SERIES_PARTS_MAX);
		expect(hasPart(series([part(1)]), thread(1))).toBe(true);
		expect(hasPart(series([part(1)]), thread(2))).toBe(false);
	});
	it('moves a part within the list', () => {
		expect(movePart(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
		expect(movePart(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
		expect(movePart(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
		expect(movePart(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
		expect(movePart(['a', 'b', 'c'], 5, 1)).toEqual(['a', 'b', 'c']);
	});
	it('the author’s save keeps the live parts, where their threads are now', () => {
		const s = series([part(1), part(2), part(3), part(4)]);
		const moved = thread(1, { category: 'lounge' });
		expect(
			liveParts(s, found(moved, thread(2, { deleted: true }), thread(4, { owner: 'bob' })))
		).toEqual([part(1, 'lounge')]);
	});
});

describe('seriesView', () => {
	const s = series([part(1), part(2), part(3), part(4)]);

	it('numbers the parts the reader sees among themselves, with previous and next', () => {
		// part 2 is deleted, part 4 unreadable (not found)
		const v = seriesView(s, found(thread(1), thread(2, { deleted: true }), thread(3)), thread(3));
		expect(v.parts.map((p) => [p.n, p.thread.shortname])).toEqual([
			[1, 't1'],
			[2, 't3']
		]);
		expect(v.at).toBe(1);
		expect(v.prev?.shortname).toBe('t1');
		expect(v.next).toBeNull();
		expect(v.title).toBe('A guide');
	});
	it('the first part has no previous, the last no next', () => {
		const v = seriesView(s, found(thread(1), thread(2), thread(3), thread(4)), thread(1));
		expect([v.at, v.prev, v.next?.shortname]).toEqual([0, null, 't2']);
	});
	it('a part written by someone else never shows', () => {
		const v = seriesView(s, found(thread(1), thread(2, { owner: 'bob' })), thread(2));
		expect(v.parts.map((p) => p.thread.shortname)).toEqual(['t1']);
		expect(v.at).toBe(-1);
		expect(v.prev).toBeNull();
		expect(v.next).toBeNull();
	});
});
