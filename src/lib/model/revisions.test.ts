import { describe, expect, it } from 'vitest';
import {
	MAX_REVISIONS,
	editHistory,
	isoInstant,
	revisionsOf,
	withPreviousVersion
} from './revisions';
import type { PostRevision, Reply, Thread } from './types';

const CREATED = '2026-11-01T08:00:00.000Z';
const NOW = new Date('2026-11-20T12:00:00.000Z');

const thread = (body: Partial<Thread['body']> = {}): Thread => ({
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 'ab12' },
	shortname: 'ab12',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'alice',
	createdAt: new Date(CREATED),
	updatedAt: new Date(CREATED),
	body: {
		title: 'Title',
		body: 'Body',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {},
		...body
	}
});

const reply = (body: Partial<Reply['body']> = {}): Reply => ({
	uuid: 'u2',
	ref: { subpath: '/c/pub/general/ab12', shortname: 'r1' },
	shortname: 'r1',
	thread: { subpath: '/c/pub/general', shortname: 'ab12' },
	owner: 'bob',
	createdAt: new Date(CREATED),
	updatedAt: new Date(CREATED),
	body: { body: 'answer', quote_of: null, parent: null, deleted: false, ...body }
});

const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}T08:00:00.000Z`;

describe('isoInstant', () => {
	it('takes an ISO date and time or a Date, and nothing looser', () => {
		expect(isoInstant('2026-11-10T09:00:00.000Z')).toBe('2026-11-10T09:00:00.000Z');
		expect(isoInstant('2026-11-10T12:00:00+03:00')).toBe('2026-11-10T09:00:00.000Z');
		expect(isoInstant(new Date(CREATED))).toBe(CREATED);
		for (const bad of ['1', '2026-11-10', 'Nov 10 2026', '2026-02-31T25:00Z', '', 0, null, {}])
			expect(isoInstant(bad), String(bad)).toBeNull();
		expect(isoInstant(new Date(NaN))).toBeNull();
	});
});

describe('revisionsOf', () => {
	it('keeps a title only where titles belong', () => {
		const v = [{ at: day(2), title: 'T', body: 'b' }];
		expect(revisionsOf(v, true)).toEqual([{ at: day(2), title: 'T', body: 'b' }]);
		expect(revisionsOf(v, false)).toEqual([{ at: day(2), body: 'b' }]);
	});
});

describe('withPreviousVersion', () => {
	it('appends the current title and text of a thread, dated by its creation when never edited', () => {
		expect(withPreviousVersion(thread(), NOW)).toEqual([
			{ at: CREATED, title: 'Title', body: 'Body' }
		]);
	});

	it('dates it by the last edit and keeps the earlier ones before it', () => {
		const kept = [{ at: CREATED, body: 'first' }];
		expect(withPreviousVersion(reply({ edited_at: day(5), revisions: kept }), NOW)).toEqual([
			{ at: CREATED, body: 'first' },
			{ at: day(5), body: 'answer' }
		]);
	});

	it('falls back to now for a post without a valid date', () => {
		const r = reply({ edited_at: 'garbage' });
		r.createdAt = new Date(NaN);
		expect(withPreviousVersion(r, NOW)).toEqual([{ at: NOW.toISOString(), body: 'answer' }]);
	});

	it(`keeps at most ${MAX_REVISIONS}: the oldest goes`, () => {
		const kept = Array.from({ length: MAX_REVISIONS }, (_, i) => ({
			at: day(i + 1),
			body: `v${i}`
		}));
		const out = withPreviousVersion(reply({ edited_at: day(20), revisions: kept }), NOW);
		expect(out).toHaveLength(MAX_REVISIONS);
		expect(out[0].body).toBe('v1');
		expect(out.at(-1)).toEqual({ at: day(20), body: 'answer' });
	});
});

describe('editHistory', () => {
	const revs = (...r: PostRevision[]) => r;

	it('lists the current version first, then the kept ones newest first, each marked against the one before', () => {
		const t = thread({
			title: 'Title v3',
			body: 'one\nthree',
			edited_at: day(3),
			revisions: revs(
				{ at: CREATED, title: 'Title', body: 'one\ntwo' },
				{ at: day(2), title: 'Title', body: 'one\n2' }
			)
		});
		const h = editHistory(t);
		expect(h.capped).toBe(false);
		expect(h.versions.map((v) => [v.kind, v.at.toISOString(), v.title])).toEqual([
			['current', day(3), 'Title v3'],
			['earlier', day(2), 'Title'],
			['original', CREATED, 'Title']
		]);
		const [cur, mid, first] = h.versions;
		expect(cur).toMatchObject({ titleBefore: 'Title', compared: true, changed: true });
		expect(cur.lines).toEqual([
			{ kind: 'same', text: 'one' },
			{ kind: 'del', text: '2' },
			{ kind: 'add', text: 'three' }
		]);
		expect(mid).toMatchObject({ titleBefore: null, compared: true, changed: true });
		expect(first).toMatchObject({ titleBefore: null, compared: false, changed: false });
		expect(first.lines).toEqual([
			{ kind: 'same', text: 'one' },
			{ kind: 'same', text: 'two' }
		]);
	});

	it('a reply has no titles; a version identical to the one before is not changed', () => {
		const h = editHistory(
			reply({ body: 'same', edited_at: day(4), revisions: revs({ at: day(3), body: 'same' }) })
		);
		expect(h.versions.map((v) => [v.kind, v.title, v.changed])).toEqual([
			['current', null, false],
			['original', null, false]
		]);
	});

	it(`with ${MAX_REVISIONS} kept, the oldest is not known to be the original`, () => {
		const kept = Array.from({ length: MAX_REVISIONS }, (_, i) => ({
			at: day(i + 1),
			body: `v${i}`
		}));
		const h = editHistory(reply({ edited_at: day(20), revisions: kept }));
		expect(h.capped).toBe(true);
		expect(h.versions).toHaveLength(MAX_REVISIONS + 1);
		expect(h.versions.at(-1)?.kind).toBe('earlier');
	});

	it('reads the kept versions defensively and shows no title change it cannot know', () => {
		const t = thread({
			edited_at: 'not a date',
			revisions: [{ at: day(2), body: 'Body' }, { nonsense: true }] as never
		});
		const h = editHistory(t);
		expect(h.versions.map((v) => [v.kind, v.at.toISOString(), v.title, v.titleBefore])).toEqual([
			['current', CREATED, 'Title', null],
			['original', day(2), null, null]
		]);
	});
});
