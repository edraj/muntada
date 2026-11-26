import { describe, expect, it } from 'vitest';
import { buildThreadSchema, replySchema } from './schemas';
import {
	WIKI_TIERS,
	mayEditWiki,
	wikiEditOf,
	wikiRestrictedFields,
	wikiStamp,
	wikiTier,
	type WikiWho
} from './wiki';

const threadKeys = Object.keys(
	(
		buildThreadSchema({ key: 'q', label: {}, icon: '', qa: true, fields: [] }) as {
			properties: Record<string, unknown>;
		}
	).properties
);

describe('the wiki grant’s limits', () => {
	it('reaches the tiers where members reply, never staff tiers or priv', () => {
		expect(WIKI_TIERS).toEqual(['pub', 'pubreply', 'mem', 'memreply']);
		expect(wikiTier('priv')).toBe(false);
		expect(wikiTier('staff')).toBe(true);
	});

	it('refuses every thread and reply key but the text and its edit date (derived from the schemas)', () => {
		const f = wikiRestrictedFields();
		for (const k of [...threadKeys, ...Object.keys(replySchema.properties)]) {
			if (k === 'body' || k === 'edited_at') expect(f).not.toContain(`payload.body.${k}`);
			else expect(f, k).toContain(`payload.body.${k}`);
		}
		expect(threadKeys).toContain('wiki');
		expect(f).toContain('payload.body.wiki');
		expect(f).toContain('payload.body.revisions');
		// link previews (round 3): only the author's composer writes them
		expect(f).toContain('payload.body.previews');
		expect(f).toContain('payload.schema_shortname');
		for (const k of ['acl', 'tags', 'displayname', 'description', 'is_active', 'relationships'])
			expect(f).toContain(k);
		expect(f).toEqual([...f].sort());
		expect(new Set(f).size).toBe(f.length);
	});
});

describe('wikiStamp', () => {
	it('is dmart’s stamp of a record as a read returns it: its local time, no zone, to the ms', () => {
		// a create's answer carries the zone; a read of the record does not
		expect(wikiStamp('2026-12-09T02:59:30.2673142+00:00')).toBe('2026-12-09T02:59:30.267');
		expect(wikiStamp('2026-12-09T05:59:30.2673142+03:00')).toBe('2026-12-09T05:59:30.267');
		expect(wikiStamp('2026-12-09T02:59:30.267314')).toBe('2026-12-09T02:59:30.267');
		expect(wikiStamp('2026-12-09T02:59:30Z')).toBe('2026-12-09T02:59:30');
		expect(wikiStamp(undefined)).toBeNull();
		expect(wikiStamp('yesterday')).toBeNull();
	});
});

describe('wikiEditOf', () => {
	const rec = (over: Record<string, unknown> = {}, body: Record<string, unknown> = {}) => ({
		resource_type: 'comment',
		attributes: {
			owner_shortname: 'bob',
			created_at: '2026-12-09T10:00:02.123456',
			payload: {
				body: { body: 'new', prev_at: '2026-12-08T10:00:00.000', prev: 'old', ...body }
			},
			...over
		}
	});

	it('reads the editor and date from dmart and the texts from the payload', () => {
		expect(wikiEditOf(rec())).toEqual({
			editor: 'bob',
			created: new Date('2026-12-09T10:00:02.123'),
			body: 'new',
			prevAt: '2026-12-08T10:00:00.000',
			prev: 'old'
		});
		// dmart leaves "" out: a missing text is '', a missing date the post as first written
		expect(
			wikiEditOf(rec({}, { body: undefined, prev: undefined, prev_at: undefined }))
		).toMatchObject({ body: '', prev: '', prevAt: null });
		expect(wikiEditOf(rec({}, { prev_at: '' }))?.prevAt).toBeNull();
	});

	it('drops what is not a well-formed record', () => {
		expect(wikiEditOf({ ...rec(), resource_type: 'media' })).toBeNull();
		expect(wikiEditOf(rec({ owner_shortname: undefined }))).toBeNull();
		expect(wikiEditOf(rec({ created_at: 'x' }))).toBeNull();
		expect(wikiEditOf(rec({ payload: {} }))).toBeNull();
		expect(wikiEditOf(rec({}, { prev_at: 'soon' }))).toBeNull();
		expect(wikiEditOf(rec({}, { prev: 3 }))).toBeNull();
		expect(wikiEditOf(rec({}, { body: ['x'] }))).toBeNull();
	});
});

describe('mayEditWiki', () => {
	const who = (over: Partial<WikiWho> = {}): WikiWho => ({
		role: 'member',
		roles: ['montada_member'],
		space: 'montada',
		suspended: false,
		queue: false,
		...over
	});

	it('a member in the tiers where members reply, not elsewhere', () => {
		for (const t of WIKI_TIERS) expect(mayEditWiki(who(), t), t).toBe(true);
		for (const t of ['pubstaff', 'memstaff', 'staff', 'priv'] as const)
			expect(mayEditWiki(who(), t), t).toBe(false);
	});

	it('staff in every shared tier, nobody in priv, nobody suspended or without a forum role', () => {
		expect(mayEditWiki(who({ role: 'moderator' }), 'staff')).toBe(true);
		expect(mayEditWiki(who({ role: 'admin' }), 'pubstaff')).toBe(true);
		expect(mayEditWiki(who({ role: 'admin' }), 'priv')).toBe(false);
		expect(mayEditWiki(who({ suspended: true }), 'pub')).toBe(false);
		expect(mayEditWiki(who({ role: 'anonymous', roles: [] }), 'pub')).toBe(false);
	});

	it('with the approval queue on, only a trusted member', () => {
		expect(mayEditWiki(who({ queue: true }), 'pub')).toBe(false);
		expect(
			mayEditWiki(who({ queue: true, roles: ['montada_member', 'montada_trusted'] }), 'pub')
		).toBe(true);
	});
});
