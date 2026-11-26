import { describe, expect, it } from 'vitest';
import type { ResponseRecord } from '@edraj/tsdmart';
import {
	parseDmartDate,
	toCategory,
	toIndexedReply,
	toNotification,
	toProfile,
	toReply,
	toReport,
	toThread
} from './mappers';
import { MAX_REVISIONS } from './revisions';

function rec(over: Record<string, unknown>): ResponseRecord {
	return {
		resource_type: 'content',
		uuid: 'u',
		shortname: 'ab12',
		subpath: 'c/pub/general',
		...over
	} as unknown as ResponseRecord;
}
const attrs = (payload: unknown, extra: object = {}) => ({
	attributes: {
		is_active: true,
		owner_shortname: 'alice',
		created_at: '2026-11-17T07:41:09.189586',
		updated_at: '2026-11-17T08:00:00',
		payload,
		...extra
	}
});

describe('mappers', () => {
	it('parseDmartDate is local wall-clock', () => {
		const d = parseDmartDate('2026-11-17T07:41:09.189586');
		expect([
			d.getFullYear(),
			d.getMonth(),
			d.getDate(),
			d.getHours(),
			d.getMinutes(),
			d.getSeconds()
		]).toEqual([2026, 10, 17, 7, 41, 9]);
		expect(d.getMilliseconds()).toBe(189);
	});
	it('toThread with defaults', () => {
		const t = toThread(
			rec({ ...attrs({ schema_shortname: 'thread_question', body: { title: 'T', body: 'B' } }) })
		);
		expect(t).toMatchObject({
			tier: 'pub',
			category: 'general',
			postType: 'question',
			owner: 'alice',
			shortname: 'ab12'
		});
		expect(t.ref).toEqual({ subpath: '/c/pub/general', shortname: 'ab12' });
		expect(t.body).toEqual({
			title: 'T',
			body: 'B',
			tags: [],
			pinned: false,
			locked: false,
			deleted: false,
			accepted_reply: null,
			poll: null,
			event: null,
			fields: {},
			edited_at: null,
			revisions: []
		});
		expect(t.createdAt).toBeInstanceOf(Date);
	});
	it('toThread reads an event, with its until, and nothing malformed', () => {
		const start = Date.UTC(2026, 11, 24, 18);
		const ev = (event: unknown) =>
			toThread(
				rec({ ...attrs({ schema_shortname: 'thread_discussion', body: { title: 'T', event } }) })
			).body.event;
		expect(ev({ start, tz: 'Asia/Baghdad', location: 'Hall' })).toEqual({
			start,
			end: null,
			tz: 'Asia/Baghdad',
			location: 'Hall',
			link: null,
			until: start + 3_600_000
		});
		expect(ev({ start: 'soon' })).toBeNull();
		expect(ev(undefined)).toBeNull();
	});
	it('toThread and toReply keep body.edited_at (R21), and only a string', () => {
		const at = '2026-11-17T09:12:00.000Z';
		const t = toThread(
			rec({
				...attrs({ schema_shortname: 'thread_discussion', body: { title: 'T', edited_at: at } })
			})
		);
		expect(t.body.edited_at).toBe(at);
		const r = toReply(
			rec({
				subpath: 'c/pub/general/ab12',
				shortname: 'r1',
				...attrs({ schema_shortname: 'reply', body: { body: 'hi', edited_at: at } })
			})
		);
		expect(r.body.edited_at).toBe(at);
		expect(r.uuid).toBe('u'); // the key of a saved reply
		const bad = toThread(
			rec({ ...attrs({ schema_shortname: 'thread_discussion', body: { edited_at: 42 } }) })
		);
		expect(bad.body.edited_at).toBeNull();
	});
	it('toThread tolerates a missing payload', () => {
		const t = toThread(
			rec({
				attributes: {
					owner_shortname: 'a',
					created_at: '2026-01-01T00:00:00',
					updated_at: '2026-01-01T00:00:00'
				}
			})
		);
		expect(t.body.title).toBe('');
		expect(t.postType).toBe('');
	});
	describe('toThread never passes a body that breaks rendering (B-I1)', () => {
		const thread = (body: unknown) =>
			toThread(rec({ ...attrs({ schema_shortname: 'thread_discussion', body }) }));
		const poll = (p: unknown) => thread({ title: 'T', body: '', poll: p }).body.poll;
		const ok = {
			question: 'Q?',
			options: [
				{ key: 'a', label: 'A' },
				{ key: 'b', label: 'B' }
			],
			multiple: true,
			closes_at: '2026-12-01T10:00:00.000Z'
		};

		it('keeps tags as unique, non-empty strings (no each_key_duplicate)', () => {
			const t = thread({ title: 'T', tags: ['x', 'x', '', 7, null, { a: 1 }, ['y'], 'y', 'x'] });
			expect(t.body.tags).toEqual(['x', 'y']);
		});
		it('caps the number of tags', () => {
			const many = Array.from({ length: 100 }, (_, i) => `t${i}`);
			const t = thread({ title: 'T', tags: many });
			expect(t.body.tags.length).toBeLessThanOrEqual(20);
			expect(t.body.tags).toEqual(many.slice(0, t.body.tags.length));
		});
		it('drops tags that are not an array', () => {
			expect(thread({ title: 'T', tags: 'x' }).body.tags).toEqual([]);
			expect(thread({ title: 'T', tags: { 0: 'x' } }).body.tags).toEqual([]);
		});

		it('keeps a well-formed poll', () => {
			expect(poll(ok)).toEqual(ok);
			expect(poll({ question: 'Q?', options: ok.options })).toEqual({
				question: 'Q?',
				options: ok.options,
				multiple: false,
				closes_at: null
			});
		});
		it('drops the extra keys of a poll and its options', () => {
			const p = poll({
				...ok,
				extra: 1,
				options: [
					{ key: 'a', label: 'A', x: 1 },
					{ key: 'b', label: 'B' }
				]
			});
			expect(p).toEqual(ok);
		});
		it('rejects a malformed poll as no poll', () => {
			const bad: unknown[] = [
				{},
				[],
				'poll',
				7,
				{ question: 'Q?' },
				{ question: 'Q?', options: 'a,b' },
				{ question: 'Q?', options: [] },
				{ question: 'Q?', options: [{ key: 'a', label: 'A' }] },
				{ question: 'Q?', options: [null, null] },
				{ question: 'Q?', options: [{ key: 'a', label: 'A' }, null] },
				{ question: 'Q?', options: [{ key: 'a', label: 'A' }, { key: 'b' }] },
				{
					question: 'Q?',
					options: [
						{ key: 'a', label: 'A' },
						{ key: 2, label: 'B' }
					]
				},
				{
					question: 'Q?',
					options: [
						{ key: 'a', label: 'A' },
						{ key: '', label: 'B' }
					]
				},
				{
					question: 'Q?',
					options: [
						{ key: 'a', label: 'A' },
						{ key: 'a', label: 'B' }
					]
				},
				{ question: 7, options: ok.options },
				{ options: ok.options }
			];
			for (const p of bad) expect(poll(p), JSON.stringify(p)).toBeNull();
		});
		it('normalizes a poll multiple and closes_at of the wrong type', () => {
			expect(poll({ ...ok, multiple: 'yes', closes_at: 5 })).toMatchObject({
				multiple: false,
				closes_at: null
			});
		});

		it('keeps fields only as a plain object of primitive values', () => {
			for (const f of [null, 'x', 7, true, ['a'], [{ a: 1 }]]) {
				expect(thread({ title: 'T', fields: f }).body.fields, JSON.stringify(f)).toEqual({});
			}
			const t = thread({
				title: 'T',
				fields: { a: 'x', n: 2, b: false, o: { toString: 1 }, l: [1], z: null }
			});
			expect(t.body.fields).toEqual({ a: 'x', n: 2, b: false });
		});
		it('does not let a "__proto__" field key change the prototype', () => {
			const body = JSON.parse('{"title":"T","fields":{"__proto__":{"polluted":"yes"},"a":"x"}}');
			const f = thread(body).body.fields as Record<string, unknown>;
			expect(Object.getPrototypeOf(f)).toBe(Object.prototype);
			expect((f as { polluted?: unknown }).polluted).toBeUndefined();
			expect(f.a).toBe('x');
		});

		it('reads non-string titles and bodies as empty strings', () => {
			const t = thread({ title: { toString: 1 }, body: ['x'] });
			expect(t.body.title).toBe('');
			expect(t.body.body).toBe('');
		});
	});
	describe('revisions (member-written: only well-formed versions are read)', () => {
		const AT = '2026-11-10T09:00:00.000Z';
		const thread = (body: Record<string, unknown>) =>
			toThread(
				rec(attrs({ schema_shortname: 'thread_discussion', body: { title: 'T', ...body } }))
			);
		const reply = (body: Record<string, unknown>) =>
			toReply(rec({ subpath: 'c/pub/general/ab12', ...attrs({ body: { body: 'x', ...body } }) }));

		it('keeps the well-formed ones in order, skipping junk', () => {
			const revisions = [
				{ at: AT, title: 'Old', body: 'old' },
				null,
				'text',
				[{ at: AT, body: 'nested' }],
				{ body: 'no date' },
				{ at: 'last week', body: 'loose date' },
				{ at: '2026-13-45T99:00:00Z', body: 'impossible date' },
				{ at: 1731229200000, body: 'a number' },
				{ at: AT, body: { text: 'object' } },
				{ at: AT, title: 5, body: 'numeric title' },
				{ at: '2026-11-11T10:00:00+03:00', body: 'newer', extra: '<b>x</b>' }
			];
			expect(thread({ revisions }).body.revisions).toEqual([
				{ at: AT, title: 'Old', body: 'old' },
				{ at: '2026-11-11T07:00:00.000Z', body: 'newer' }
			]);
		});

		it('reads a missing body as empty (dmart leaves "" out) and ignores a reply’s title', () => {
			expect(reply({ revisions: [{ at: AT, title: 'no titles here' }] }).body.revisions).toEqual([
				{ at: AT, body: '' }
			]);
		});

		it(`reads only the newest ${MAX_REVISIONS}, whatever the stored length`, () => {
			const revisions = Array.from({ length: 5000 }, (_, i) => ({ at: AT, body: `v${i}` }));
			const got = reply({ revisions }).body.revisions ?? [];
			expect(got.map((r) => r.body)).toEqual(
				Array.from({ length: MAX_REVISIONS }, (_, i) => `v${5000 - MAX_REVISIONS + i}`)
			);
		});

		it('reads none from a non-array, or from a deleted post', () => {
			for (const revisions of [null, 'x', 7, { 0: { at: AT, body: 'b' } }])
				expect(reply({ revisions }).body.revisions).toEqual([]);
			const kept = [{ at: AT, body: 'old' }];
			expect(reply({ deleted: true, revisions: kept }).body.revisions).toEqual([]);
			expect(thread({ deleted: true, revisions: kept }).body.revisions).toEqual([]);
		});
	});
	it('toReply reads a malformed body safely', () => {
		const r = toReply(
			rec({
				subpath: 'c/pub/general/ab12',
				shortname: 'r1',
				...attrs({
					schema_shortname: 'reply',
					body: { body: { toString: 1 }, quote_of: 7, deleted: 'yes', edited_at: [] }
				})
			})
		);
		expect(r.body).toEqual({
			body: '',
			quote_of: null,
			parent: null,
			deleted: false,
			edited_at: null,
			revisions: []
		});
		const none = toReply(rec({ subpath: 'c/pub/general/ab12', ...attrs({ body: 'text' }) }));
		expect(none.body).toEqual({
			body: '',
			quote_of: null,
			parent: null,
			deleted: false,
			edited_at: null,
			revisions: []
		});
	});
	it('toReply', () => {
		const r = toReply(
			rec({
				subpath: 'c/pub/general/ab12',
				shortname: 'r1',
				...attrs({ schema_shortname: 'reply', body: { body: 'hi' } })
			})
		);
		expect(r.thread).toEqual({ subpath: '/c/pub/general', shortname: 'ab12' });
		expect(r.ref).toEqual({ subpath: '/c/pub/general/ab12', shortname: 'r1' });
		expect(r.body).toEqual({
			body: 'hi',
			quote_of: null,
			parent: null,
			deleted: false,
			edited_at: null,
			revisions: []
		});
	});
	it('toCategory', () => {
		const c = toCategory(
			rec({
				subpath: 'categories',
				shortname: 'general',
				...attrs({
					schema_shortname: 'category',
					body: { name: { en: 'G' }, tier: 'pub', order: 2 }
				})
			})
		);
		expect(c).toMatchObject({
			key: 'general',
			name: { en: 'G' },
			tier: 'pub',
			order: 2,
			parent: null,
			post_types: [],
			icon: '',
			color: '',
			description: {}
		});
	});
	it('toProfile', () => {
		const p = toProfile(
			rec({
				subpath: 'profiles/alice',
				shortname: 'profile',
				...attrs({ schema_shortname: 'profile', body: { displayname: 'Al' } })
			})
		);
		expect(p).toEqual({
			shortname: 'alice',
			displayname: 'Al',
			bio: '',
			locale: null,
			avatar: null,
			show_online: true,
			signature: ''
		});
	});
	it('toProfile: an inactive profile is a deleted account’s', () => {
		const at = (is_active: boolean) =>
			toProfile(
				rec({
					subpath: 'profiles/alice',
					shortname: 'profile',
					attributes: {
						is_active,
						payload: { schema_shortname: 'profile', body: { displayname: 'Deleted member' } }
					}
				})
			);
		expect(at(false).deleted).toBe(true);
		expect('deleted' in at(true)).toBe(false);
	});
	it('toProfile reads signature', () => {
		const p = toProfile(
			rec({
				subpath: 'profiles/alice',
				shortname: 'profile',
				...attrs({ schema_shortname: 'profile', body: { signature: 'hi' } })
			})
		);
		expect(p.signature).toBe('hi');
	});
	it('toProfile reads show_online', () => {
		const mk = (body: Record<string, unknown>) =>
			toProfile(
				rec({
					subpath: 'profiles/alice',
					shortname: 'profile',
					...attrs({ schema_shortname: 'profile', body })
				})
			);
		expect(mk({ show_online: false }).show_online).toBe(false);
		expect(mk({ show_online: true }).show_online).toBe(true);
	});
	it('toNotification', () => {
		const n = toNotification(
			rec({
				subpath: 'notifications/alice',
				shortname: 'n1',
				...attrs({
					schema_shortname: 'notification',
					body: { kind: 'reply', actor: 'bob', target: { subpath: '/c/pub/g', shortname: 't' } }
				})
			}),
			'ittest'
		);
		expect(n).toMatchObject({
			shortname: 'n1',
			kind: 'reply',
			actor: 'alice',
			read: false,
			excerpt: ''
		});
		expect(n.target).toEqual({ subpath: '/c/pub/g', shortname: 't' });
	});
	it('toNotification takes actor from owner_shortname, not the body', () => {
		const n = toNotification(
			rec({
				subpath: 'notifications/bob',
				shortname: 'n2',
				...attrs({ schema_shortname: 'notification', body: { kind: 'reply', actor: 'mallory' } })
			}),
			'ittest'
		);
		expect(n.actor).toBe('alice');
	});
	describe('toNotification follow_reply actor', () => {
		const make = (owner: string, kind: string, followAlerts = true, space = 'ittest') =>
			toNotification(
				rec({
					subpath: 'notifications/carol',
					shortname: 'n3',
					...attrs(
						{ schema_shortname: 'notification', body: { kind, actor: 'bob' } },
						{ owner_shortname: owner }
					)
				}),
				space,
				{ followAlerts }
			);
		it('takes body.actor when the notifier bot owns a follow_reply', () => {
			expect(make('ittest_notifier', 'follow_reply').actor).toBe('bob');
		});
		it('ignores body.actor while follow alerts are off (a squatted bot name before an upgrade)', () => {
			expect(make('ittest_notifier', 'follow_reply', false).actor).toBe('ittest_notifier');
		});
		it('ignores body.actor when anyone else owns it', () => {
			expect(make('mallory', 'follow_reply').actor).toBe('mallory');
		});
		it('keeps owner_shortname for other kinds, even from the notifier', () => {
			expect(make('ittest_notifier', 'reply').actor).toBe('ittest_notifier');
		});
		it("takes a new-thread alert's actor from the notifier as well, with what it came by", () => {
			expect(make('ittest_notifier', 'follow_thread').actor).toBe('bob');
			expect(make('mallory', 'follow_thread').actor).toBe('mallory');
			const via = (v: unknown, kind = 'follow_thread') =>
				toNotification(
					rec({
						subpath: 'notifications/carol',
						shortname: 'n4',
						...attrs({ schema_shortname: 'notification', body: { kind, actor: 'bob', via: v } })
					}),
					'ittest'
				).via;
			expect(via('category')).toBe('category');
			expect(via('tag')).toBe('tag');
			expect(via('thread')).toBeUndefined();
			expect(via('tag', 'reply')).toBeUndefined();
		});
		it("takes a search alert's actor and words from the notifier only (round 3)", () => {
			const search = (owner: string, follow = true) =>
				toNotification(
					rec({
						subpath: 'notifications/carol',
						shortname: 'n5',
						...attrs(
							{
								schema_shortname: 'notification',
								body: { kind: 'follow_search', actor: 'bob', query: 'rice cooker' }
							},
							{ owner_shortname: owner }
						)
					}),
					'ittest',
					{ followAlerts: follow }
				);
			expect(search('ittest_notifier')).toMatchObject({ actor: 'bob', query: 'rice cooker' });
			expect(search('mallory')).toMatchObject({ actor: 'mallory', query: '' });
			expect(search('ittest_notifier', false)).toMatchObject({
				actor: 'ittest_notifier',
				query: ''
			});
			expect(make('ittest_notifier', 'follow_thread').query).toBeUndefined();
		});
	});
	it('toThread carries the record uuid', () => {
		expect(toThread(rec({ uuid: 'abc-123', ...attrs({ body: {} }) })).uuid).toBe('abc-123');
	});
	it('toReport', () => {
		const r = toReport(
			rec({
				subpath: 'reports',
				shortname: 'r1',
				...attrs({
					schema_shortname: 'report',
					body: { reason: 'spam', target: { subpath: '/c/pub/g', shortname: 't' } }
				})
			})
		);
		expect(r).toMatchObject({
			status: 'open',
			resolution: null,
			reporter: 'alice',
			note: '',
			reason: 'spam',
			category: '',
			private: true
		});
	});
	it('toReport reads category, and private only when it is a boolean', () => {
		const mk = (body: object) =>
			toReport(rec({ subpath: 'reports', shortname: 'r', ...attrs({ body }) }));
		expect(mk({ category: 'a', private: false })).toMatchObject({ category: 'a', private: false });
		expect(mk({ category: 'a', private: true })).toMatchObject({ private: true });
		expect(mk({ category: 'a', private: 'false' })).toMatchObject({ private: true });
		expect(mk({ category: 'a' })).toMatchObject({ category: 'a', private: true });
	});
});

describe('toReply parent', () => {
	it('toReply reads parent: a string as stored, missing or null as null, anything else as ""', () => {
		const at = (body: object) =>
			toReply(rec({ subpath: 'c/pub/general/ab12', ...attrs({ body }) }));
		expect(at({ body: 'x', parent: 'r1' }).body.parent).toBe('r1');
		expect(at({ body: 'x' }).body.parent).toBeNull();
		expect(at({ body: 'x', parent: null }).body.parent).toBeNull();
		expect(at({ body: 'x', parent: 5 }).body.parent).toBe('');
	});
});

describe('toIndexedReply', () => {
	const row = { shortname: 'r1', owner: 'bob', created_at: '2026-11-18T09:00:00', deleted: false };
	it('reads a trimmed row (no parent key: null) and a full record alike; null without a shortname or created_at', () => {
		const want = {
			shortname: 'r1',
			parent: null,
			owner: 'bob',
			createdAt: parseDmartDate('2026-11-18T09:00:00'),
			deleted: false
		};
		expect(toIndexedReply(row)).toEqual(want);
		expect(toIndexedReply({ ...row, parent: 'a', deleted: true })).toEqual({
			...want,
			parent: 'a',
			deleted: true
		});
		expect(toIndexedReply({ ...row, parent: null })?.parent).toBeNull();
		expect(toIndexedReply({ ...row, parent: 7 })?.parent).toBe('');
		const full = rec({
			shortname: 'r1',
			...attrs(
				{ schema_shortname: 'reply', body: { body: 'x', parent: 'a', deleted: true } },
				{ owner_shortname: 'bob', created_at: '2026-11-18T09:00:00' }
			)
		});
		expect(toIndexedReply(full)).toEqual({ ...want, parent: 'a', deleted: true });
		expect(toIndexedReply(rec({ shortname: 'r1', ...attrs({ body: {} }) }))?.parent).toBeNull();
		expect(toIndexedReply({ ...row, shortname: undefined })).toBeNull();
		expect(toIndexedReply({ ...row, created_at: undefined })).toBeNull();
		expect(toIndexedReply(null)).toBeNull();
		expect(toIndexedReply('r1')).toBeNull();
	});
});

describe('toCategory (section and layout)', () => {
	it('maps a category without section or layout to nulls', () => {
		const c = toCategory(rec({ ...attrs({ body: { name: { en: 'Q' }, tier: 'pub' } }) }));
		expect(c.section).toBeNull();
		expect(c.layout).toBeNull();
	});
	it('maps an unknown category layout to null', () => {
		expect(
			toCategory(
				rec({
					...attrs({ body: { name: { en: 'Q' }, tier: 'pub', layout: 'bogus', section: 'help' } })
				})
			)
		).toMatchObject({ layout: null, section: 'help' });
	});
});
