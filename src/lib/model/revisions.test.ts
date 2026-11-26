import { describe, expect, it } from 'vitest';
import {
	MAX_REVISIONS,
	editHistory,
	isoInstant,
	revisionsOf,
	withPreviousVersion
} from './revisions';
import type { PostRevision, Reply, Thread } from './types';
import { wikiEditOf, type WikiEdit } from './wiki';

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

describe('editHistory of a wiki thread', () => {
	/**
	 * A wiki edit record by `editor`: dmart made it at `at` (the date its edit gave the thread),
	 * it wrote `body`, replacing `prev` (whose `edited_at` was `prevAt`; null: the post as first
	 * written).
	 */
	const edit = (
		editor: string,
		at: string,
		body: string,
		prevAt: string | null,
		prev: string
	): WikiEdit => ({ editor, created: new Date(at), body, prevAt, prev });
	const kinds = (t: Thread, edits: WikiEdit[]) =>
		editHistory(t, edits).versions.map((v) => [
			v.kind,
			v.lines.map((l) => l.text).join('|'),
			v.by,
			v.wiki
		]);

	it('names the author of the original and the member whose wiki edit wrote the current text', () => {
		const t = thread({ wiki: true, body: 'Body by bob', edited_at: day(3) });
		expect(kinds(t, [edit('bob', day(3), 'Body by bob', null, 'Body')])).toEqual([
			['current', 'Body|Body by bob', 'bob', true],
			['original', 'Body', 'alice', false]
		]);
	});

	it('matches a version to its record by dmart’s stamp, read alike whatever the zone', () => {
		// dmart's local time without a zone, as a wiki edit writes it to `edited_at`, and the
		// record's own creation time (microseconds) as a read returns it
		const naive = '2026-11-03T08:00:00.123';
		const t = thread({ wiki: true, body: 'B2', edited_at: naive });
		const rec = wikiEditOf({
			resource_type: 'comment',
			attributes: {
				owner_shortname: 'bob',
				created_at: '2026-11-03T08:00:00.123456',
				payload: { body: { body: 'B2', prev_at: '', prev: 'Body' } }
			}
		})!;
		const h = editHistory(t, [rec]);
		expect(h.versions.map((v) => [v.kind, v.by])).toEqual([
			['current', 'bob'],
			['original', 'alice']
		]);
		expect(h.versions[0].at.getTime()).toBe(new Date(naive).getTime());
	});

	it('follows a chain of wiki edits back from the text as it is, each version under its writer', () => {
		const t = thread({ wiki: true, body: 'v3', edited_at: day(4) });
		const edits = [
			edit('bob', day(2), 'v1', null, 'Body'),
			edit('carol', day(3), 'v2', day(2), 'v1'),
			edit('dave', day(4), 'v3', day(3), 'v2')
		];
		expect(editHistory(t, edits).versions.map((v) => [v.kind, v.by])).toEqual([
			['current', 'dave'],
			['earlier', 'carol'],
			['earlier', 'bob'],
			['original', 'alice']
		]);
	});

	it('keeps the author’s own kept versions; the record of an author’s edit names it too', () => {
		// alice edited (day 2: kept), bob wiki-edited (day 3), alice edited again (day 4, recorded)
		const t = thread({
			wiki: true,
			body: 'alice again',
			edited_at: day(4),
			revisions: [
				{ at: CREATED, title: 'Title', body: 'Body' },
				{ at: day(2), title: 'Title', body: 'alice v2' },
				{ at: day(3), title: 'Title', body: 'bob v3' }
			]
		});
		const edits = [
			edit('bob', day(3), 'bob v3', day(2), 'alice v2'),
			edit('alice', day(4), 'alice again', day(3), 'bob v3')
		];
		// alice's day-2 edit has no record (made before the thread was a wiki): no name
		expect(editHistory(t, edits).versions.map((v) => [v.kind, v.by, v.wiki])).toEqual([
			['current', 'alice', true],
			['earlier', 'bob', true],
			['earlier', null, false],
			['original', 'alice', false]
		]);
	});

	it('leaves out a record that matches no version the thread really had', () => {
		const t = thread({ wiki: true, body: 'Body by bob', edited_at: day(3) });
		const honest = edit('bob', day(3), 'Body by bob', null, 'Body');
		// made without an edit (or the edit failed): its text was never the thread's
		const orphan = edit('eve', day(5), 'never written', day(3), 'Body by bob');
		// made at another time than the version it claims: a record can't claim an older version
		const late = edit('eve', day(6), 'Body by bob', null, 'garbage');
		const h = editHistory(t, [honest, orphan, late]);
		expect(h.versions.map((v) => [v.kind, v.by])).toEqual([
			['current', 'bob'],
			['original', 'alice']
		]);
		expect(h.versions.flatMap((v) => v.lines.map((l) => l.text))).not.toContain('garbage');
	});

	it('of two records claiming one version, dmart’s earliest wins', () => {
		const t = thread({ wiki: true, body: 'B2', edited_at: '2026-11-03T08:00:00.001Z' });
		const first = edit('bob', '2026-11-03T08:00:00.000Z', 'B2', null, 'Body');
		const copy = edit('eve', '2026-11-03T08:00:00.002Z', 'B2', null, 'garbage');
		const h = editHistory(t, [copy, first]);
		expect(h.versions[0].by).toBe('bob');
		expect(h.versions[1].lines.map((l) => l.text)).toEqual(['Body']);
	});

	it('an edit without its record shows without a name, and so does one its record can’t reach', () => {
		const t = thread({
			wiki: true,
			body: 'unrecorded',
			edited_at: day(5),
			revisions: [
				{ at: CREATED, title: 'Title', body: 'Body' },
				{ at: day(2), title: 'Title', body: 'alice v2' }
			]
		});
		// bob's day-3 edit is recorded and was replaced (day 5) by an edit without a record
		const edits = [edit('bob', day(3), 'bob v3', day(2), 'alice v2')];
		// bob's version is not kept: its record matches nothing, so it's left out
		expect(editHistory(t, edits).versions.map((v) => [v.kind, v.by])).toEqual([
			['current', null],
			['earlier', null],
			['original', 'alice']
		]);
		// once the author's edit keeps bob's version in the body, his record matches it
		const t2 = thread({
			...t.body,
			revisions: [...(t.body.revisions ?? []), { at: day(3), title: 'Title', body: 'bob v3' }]
		});
		expect(editHistory(t2, edits).versions.map((v) => [v.kind, v.by])).toEqual([
			['current', null],
			['earlier', 'bob'],
			['earlier', null],
			['original', 'alice']
		]);
	});

	it('a wiki edit first, then the author’s: the original comes back from the record, once', () => {
		// bob replaced the original (day 2); alice's edit (day 3) kept bob's version in the body
		const t = thread({
			wiki: true,
			body: 'alice v3',
			edited_at: day(3),
			revisions: [{ at: day(2), title: 'Title', body: 'bob v2' }]
		});
		const edits = [
			edit('bob', day(2), 'bob v2', null, 'Body'),
			edit('alice', day(3), 'alice v3', day(2), 'bob v2')
		];
		expect(kinds(t, edits)).toEqual([
			['current', 'bob v2|alice v3', 'alice', true],
			['earlier', 'Body|bob v2', 'bob', true],
			['original', 'Body', 'alice', false]
		]);
	});

	it('the author’s recorded edit of a never edited wiki keeps one original', () => {
		const t = thread({
			wiki: true,
			body: 'alice v2',
			edited_at: day(2),
			revisions: [{ at: CREATED, title: 'Title', body: 'Body' }]
		});
		expect(kinds(t, [edit('alice', day(2), 'alice v2', null, 'Body')])).toEqual([
			['current', 'Body|alice v2', 'alice', true],
			['original', 'Body', 'alice', false]
		]);
	});

	it('names nobody on a post that never was a wiki', () => {
		const t = thread({
			edited_at: day(2),
			revisions: [{ at: CREATED, title: 'Title', body: 'B' }]
		});
		expect(editHistory(t).versions.map((v) => v.by)).toEqual([null, null]);
	});

	it('brings back the original a record kept once the body keeps only the newest versions', () => {
		const kept: PostRevision[] = Array.from({ length: MAX_REVISIONS }, (_, i) => ({
			at: day(i + 2),
			title: 'Title',
			body: `v${i}`
		}));
		const t = thread({ wiki: true, body: 'now', edited_at: day(20), revisions: kept });
		const edits = [edit('bob', day(2), 'v0', null, 'first text')];
		const h = editHistory(t, edits);
		expect(h.capped).toBe(false);
		expect(h.versions.at(-1)).toMatchObject({ kind: 'original', by: 'alice', title: 'Title' });
		expect(h.versions.at(-1)?.lines.map((l) => l.text)).toEqual(['first text']);
		expect(h.versions.at(-2)).toMatchObject({ by: 'bob', wiki: true });
	});

	it('keeps an edited_at as stored in the version it writes (a wiki edit’s is dmart’s, no zone)', () => {
		const naive = '2026-11-03T08:00:00.123';
		const [prev] = withPreviousVersion(thread({ edited_at: naive }), NOW);
		expect(prev.at).toBe(naive);
	});
});
