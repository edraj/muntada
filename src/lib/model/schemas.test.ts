import { describe, expect, it } from 'vitest';
import {
	badgeSchema,
	badgesStatusSchema,
	buildThreadSchema,
	categorySchema,
	forumSettingsSchema,
	memberGroupSchema,
	notificationSchema,
	personSchema,
	profileSchema,
	replySchema,
	reportSchema
} from './schemas';
import { defaultSettings } from './defaults';
import { duplicateSchemaProps } from './duplicates';
import { TIER_KEYS } from './tiers';
import type { PostType } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
const job: PostType = {
	key: 'job',
	label: { en: 'Job' },
	icon: 'briefcase',
	qa: false,
	fields: [
		{ key: 'salary', label: { en: 'Salary' }, type: 'number', required: true },
		{
			key: 'level',
			label: { en: 'Level' },
			type: 'select',
			required: false,
			options: [
				{ value: 'jr', label: { en: 'Jr' } },
				{ value: 'sr', label: { en: 'Sr' } }
			]
		}
	]
};

/**
 * The draft-07 keywords these schemas use (type, enum, pattern, properties, required,
 * additionalProperties, propertyNames, items), enough to say whether dmart would take a body.
 * Returns the paths that fail; [] means valid.
 */
function validate(schema: any, value: unknown, at = '$'): string[] {
	const typeOf = (v: unknown) =>
		v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? 'number' : typeof v;
	const errs: string[] = [];
	if (schema.type) {
		const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
		const t = typeOf(value);
		const fits = types.some((x) => x === t || (x === 'integer' && Number.isInteger(value)));
		if (!fits) return [`${at}: ${t} is not ${types.join('|')}`];
	}
	if (schema.enum && !schema.enum.some((e: unknown) => e === value))
		errs.push(`${at}: ${JSON.stringify(value)} not in enum`);
	if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value))
		errs.push(`${at}: ${value} does not match ${schema.pattern}`);
	if (typeOf(value) === 'object') {
		const obj = value as Record<string, unknown>;
		for (const k of schema.required ?? []) if (!(k in obj)) errs.push(`${at}.${k}: missing`);
		for (const [k, v] of Object.entries(obj)) {
			if (schema.propertyNames) errs.push(...validate(schema.propertyNames, k, `${at}[key ${k}]`));
			if (schema.properties?.[k]) errs.push(...validate(schema.properties[k], v, `${at}.${k}`));
			else if (schema.additionalProperties === false) errs.push(`${at}.${k}: not allowed`);
			else if (typeof schema.additionalProperties === 'object')
				errs.push(...validate(schema.additionalProperties, v, `${at}.${k}`));
		}
	}
	if (Array.isArray(value) && schema.items)
		value.forEach((v, i) => errs.push(...validate(schema.items, v, `${at}[${i}]`)));
	return errs;
}

describe('schemas', () => {
	it('the test validator agrees with today’s settings', () => {
		const body = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
		expect(validate(forumSettingsSchema, body)).toEqual([]);
		expect(validate(forumSettingsSchema, { ...body, default_locale: 'fr' })).not.toEqual([]);
	});
	it('buildThreadSchema reflects post type fields', () => {
		const s = buildThreadSchema(job) as any;
		expect(s.properties.fields.properties.salary.type).toBe('number');
		expect(s.properties.fields.required).toEqual(['salary']);
		expect(s.properties.fields.properties.level.enum).toEqual(['jr', 'sr']);
		expect(s.required).toEqual(expect.arrayContaining(['title', 'body']));
	});
	it('requires the fields object so required post-type fields cannot be skipped', () => {
		const s = buildThreadSchema(job) as any;
		expect(s.required).toContain('fields');
		expect(s.properties.fields.type).toBe('object');
		expect(s.properties.fields.required).toContain('salary');
	});
	it('still requires fields (possibly empty) for a post type without fields', () => {
		const s = buildThreadSchema({ ...job, fields: [] }) as any;
		expect(s.required).toContain('fields');
		expect(s.properties.fields.type).toBe('object');
		expect(s.properties.fields.required ?? []).toEqual([]);
	});
	it('maps field types', () => {
		const s = buildThreadSchema({
			...job,
			fields: [
				{ key: 'a', label: {}, type: 'boolean', required: false },
				{ key: 'b', label: {}, type: 'url', required: false },
				{ key: 'c', label: {}, type: 'date', required: false }
			]
		}) as any;
		expect(s.properties.fields.properties.a.type).toBe('boolean');
		expect(s.properties.fields.properties.b.format).toBe('uri');
		expect(s.properties.fields.required).toBeUndefined();
	});
	it('thread tags are unique strings (a duplicate tag would break keyed lists, B-I1)', () => {
		const s = buildThreadSchema(job) as any;
		expect(s.properties.tags).toEqual({
			type: 'array',
			items: { type: 'string' },
			uniqueItems: true
		});
	});
	it('threads and replies accept an optional edited_at string (R21)', () => {
		for (const s of [buildThreadSchema(job) as any, replySchema as any]) {
			expect(s.properties.edited_at).toEqual({ type: 'string' });
			expect(s.required).not.toContain('edited_at');
			expect(s.additionalProperties).not.toBe(false);
		}
	});
	it('threads and replies take optional, loosely typed revisions (the kept earlier versions)', () => {
		const thread = { title: 'T', body: 'B', fields: {} };
		const kept = [{ at: '2026-11-10T09:00:00.000Z', title: 'Old', body: 'old' }];
		for (const [s, post] of [
			[buildThreadSchema({ ...job, fields: [] }) as any, thread],
			[replySchema as any, { body: 'B' }]
		]) {
			expect(s.properties.revisions.type).toBe('array');
			expect(s.required).not.toContain('revisions');
			expect(validate(s, post)).toEqual([]);
			expect(validate(s, { ...post, revisions: kept })).toEqual([]);
			expect(validate(s, { ...post, revisions: [{ at: '2026-11-10', body: '' }] })).toEqual([]);
			expect(validate(s, { ...post, revisions: 'x' })).not.toEqual([]);
		}
	});
	it('forum settings take an optional auth_page with i18n title and description', () => {
		const s = forumSettingsSchema as any;
		const i18nText = {
			type: 'object',
			properties: { en: { type: 'string' }, ar: { type: 'string' } },
			additionalProperties: false
		};
		expect(s.properties.auth_page).toEqual({
			type: 'object',
			properties: { title: i18nText, description: i18nText }
		});
		// optional: settings stored before it existed stay valid, and so do ones that have it
		expect(s.required).not.toContain('auth_page');
		const without = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
		delete (without as Partial<typeof without>).auth_page;
		const withIt = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
		for (const body of [without, withIt]) {
			for (const key of s.required) expect(body).toHaveProperty(key);
		}
		expect(withIt.auth_page).toBeDefined();
		expect(s.additionalProperties).not.toBe(false);
	});
	it('forum settings schema accepts settings with and without member_tags', () => {
		const s = forumSettingsSchema as any;
		expect(s.required).not.toContain('member_tags');
		const mt = s.properties.member_tags;
		expect(mt.type).toBe('array');
		expect(Object.keys(mt.items.properties)).toEqual(['key', 'builtin', 'name', 'color']);
		expect(mt.items.additionalProperties).toBe(false);
		const withIt = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
		const without: Record<string, unknown> = { ...withIt };
		delete without.member_tags;
		for (const body of [withIt, without]) {
			for (const key of s.required) expect(body).toHaveProperty(key);
		}
		expect(withIt.member_tags).toHaveLength(3);
	});
	it('forum settings schema accepts custom_roles with applied null, {} and a map, and refuses an unknown power', () => {
		const s = forumSettingsSchema as any;
		expect(s.required).not.toContain('custom_roles');
		const settings = (custom_roles: unknown) => ({
			...defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' }),
			custom_roles
		});
		const founders = {
			key: 'rk3j9x2ab',
			name: { en: 'Founders', ar: 'المؤسسون' },
			description: {},
			powers: { founders: 'read', annc: 'moderate' }
		};
		const without: Record<string, unknown> = { ...settings([]) };
		delete without.custom_roles;
		for (const body of [
			without,
			settings([]),
			settings([{ ...founders, applied: null }]),
			settings([{ ...founders, applied: {} }]),
			settings([{ ...founders, applied: { founders: 'read', annc: 'start' } }]),
			settings([founders]), // a stored `applied: null` comes back without the key
			settings([{ ...founders, applied: {}, powers: {}, retired: true }]),
			settings([{ ...founders, applied: {}, ceiling: { founders: 'read', annc: 'moderate' } }]),
			settings([{ ...founders, applied: null, ceiling: {} }])
		])
			expect(validate(s, body), JSON.stringify(body.custom_roles)).toEqual([]);
		for (const bad of [
			{ ...founders, powers: { founders: 'admin' } },
			{ ...founders, applied: { founders: 'owner' } },
			{ ...founders, key: 'founders' },
			{ ...founders, powers: { 'a/b': 'read' } },
			{ ...founders, retired: false },
			{ ...founders, ceiling: { founders: 'owner' } },
			{ ...founders, ceiling: null },
			{ ...founders, extra: 1 },
			{ name: {}, powers: {} }
		])
			expect(validate(s, settings([bad])), JSON.stringify(bad)).not.toEqual([]);
		expect(validate(s, settings({ rk3j9x2ab: founders }))).not.toEqual([]);
	});
	it('badge, group, person and status schemas', () => {
		expect((badgeSchema as any).required).toEqual(['tags']);
		expect((memberGroupSchema as any).properties.role.enum).toEqual(['moderator', null]);
		expect((personSchema as any).properties.own_role.enum).toEqual([
			'member',
			'moderator',
			'admin'
		]);
		// R9: the role the bookkeeping last wrote or saw; optional, so older records stay valid
		expect((personSchema as any).properties.applied_role).toEqual({
			type: ['string', 'null'],
			enum: ['member', 'moderator', 'admin', null]
		});
		// R12: the role a write is about to put on the account; optional the same way
		expect((personSchema as any).properties.pending_role).toEqual({
			type: ['string', 'null'],
			enum: ['member', 'moderator', 'admin', null]
		});
		expect((personSchema as any).required).toEqual(['own_role', 'tags']);
		expect((badgesStatusSchema as any).required).toEqual(['stale']);
	});
	it('a group gives custom roles, a person holds them directly with applied and pending lists, all optional', () => {
		const K = 'rk3j9x2ab';
		const group = { name: { en: 'G' }, members: ['bob'], tags: [] };
		expect(validate(memberGroupSchema, group)).toEqual([]); // stored before custom roles
		expect(validate(memberGroupSchema, { ...group, custom_roles: [] })).toEqual([]);
		expect(validate(memberGroupSchema, { ...group, custom_roles: [K] })).toEqual([]);
		expect(validate(memberGroupSchema, { ...group, custom_roles: ['moderator'] })).not.toEqual([]);
		expect((memberGroupSchema as any).required).toEqual(['name', 'members', 'tags']);

		const person = { own_role: 'member', tags: [] };
		expect(validate(personSchema, person)).toEqual([]); // stored before custom roles
		for (const body of [
			{ ...person, custom_roles: [K], applied_custom: [K], pending_custom: null },
			{ ...person, custom_roles: [], applied_custom: null, pending_custom: [K] },
			{ ...person, custom_roles: [], applied_custom: [] }
		])
			expect(validate(personSchema, body), JSON.stringify(body)).toEqual([]);
		for (const bad of [
			{ ...person, custom_roles: ['admin'] },
			{ ...person, applied_custom: ['x'] },
			{ ...person, pending_custom: 'rk3j9x2ab' },
			{ ...person, custom_roles: null }
		])
			expect(validate(personSchema, bad), JSON.stringify(bad)).not.toEqual([]);
		expect((personSchema as any).required).toEqual(['own_role', 'tags']);
	});
	it('a reply may carry parent, a string or null, and need not', () => {
		expect((replySchema as any).properties.parent).toEqual({ type: ['string', 'null'] });
		expect((replySchema as any).required).toEqual(['body']);
	});
	it('notification kinds include side_reply, quote, follow_thread, duplicate and follow_search', () => {
		expect((notificationSchema as any).properties.kind.enum).toEqual([
			'reply',
			'mention',
			'accepted',
			'moderation',
			'follow_reply',
			'side_reply',
			'quote',
			'follow_thread',
			'duplicate',
			'follow_search'
		]);
	});
	it('a thread schema takes a duplicate mark: the original and whether the mark locked it', () => {
		const t = buildThreadSchema({ key: 'x', label: {}, icon: '', qa: false, fields: [] }) as any;
		expect(t.properties.duplicate_of).toEqual(duplicateSchemaProps.duplicate_of);
		expect(t.properties.duplicate_locked).toEqual({ type: ['boolean', 'null'] });
		expect(t.properties.duplicate_of.type).toContain('null');
		expect(t.properties.duplicate_of.required).toEqual(['category', 'shortname', 'title']);
		expect(t.required).toEqual(['title', 'body', 'fields']);
	});
	it('the category schema tier enum is every tier', () => {
		expect((categorySchema as any).properties.tier.enum).toEqual(TIER_KEYS);
	});
	it('static schemas are draft-07 objects', () => {
		for (const s of [
			forumSettingsSchema,
			categorySchema,
			replySchema,
			profileSchema,
			notificationSchema,
			reportSchema
		]) {
			expect((s as any).type).toBe('object');
			expect((s as any).$schema).toContain('draft-07');
		}
		expect((replySchema as any).required).toContain('body');
	});
	it('declares the presence fields', () => {
		const f = (forumSettingsSchema as any).properties.features.properties;
		expect(f.online).toEqual({ type: 'boolean' });
		expect(f.top_contributors).toEqual({ type: 'boolean' });
		expect((profileSchema as any).properties.show_online).toEqual({ type: 'boolean' });
	});
	it('declares the signature fields, optional', () => {
		const f = (forumSettingsSchema as any).properties.features;
		expect(f.properties.signatures).toEqual({ type: 'boolean' });
		expect(f.required).toBeUndefined();
		expect((profileSchema as any).properties.signature).toEqual({
			type: 'string',
			maxLength: 300
		});
	});
});

describe('the announcement bar in the settings schema', () => {
	const body = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
	const a = { on: true, text: 'Hi', tone: 'warning', audience: 'members', ends_at: 1796303000000 };

	it('takes none, an announcement, and one without an end', () => {
		expect(validate(forumSettingsSchema, { ...body, announcement: null })).toEqual([]);
		expect(validate(forumSettingsSchema, { ...body, announcement: a })).toEqual([]);
		const { ends_at: _end, ...open } = a;
		void _end;
		expect(validate(forumSettingsSchema, { ...body, announcement: open })).toEqual([]);
	});

	it('refuses an unknown tone, audience or key, and caps the text at 280', () => {
		for (const bad of [
			{ ...a, tone: 'loud' },
			{ ...a, audience: 'robots' },
			{ ...a, colour: 'red' },
			{ ...a, ends_at: 'tomorrow' }
		])
			expect(validate(forumSettingsSchema, { ...body, announcement: bad })).not.toEqual([]);
		const s = forumSettingsSchema as any;
		expect(s.properties.announcement.properties.text.maxLength).toBe(280);
	});
});

describe('earned ranks in the settings schema', () => {
	const body = defaultSettings({ name: { en: 'X' }, locale: 'en', preset: 'daftar' });
	const ladder = [
		{ name: { en: 'New', ar: 'جديد' }, min: 0 },
		{ name: { ar: 'نشيط' }, min: 50 }
	];

	it('takes none, an off setting without a ladder, and a ladder', () => {
		expect(validate(forumSettingsSchema, { ...body, ranks: null })).toEqual([]);
		expect(validate(forumSettingsSchema, { ...body, ranks: { on: false } })).toEqual([]);
		expect(validate(forumSettingsSchema, { ...body, ranks: { on: true, ladder } })).toEqual([]);
	});

	it('refuses an unknown key, a rung without points, a fraction and a third language', () => {
		for (const bad of [
			{ on: true, ladder, colour: 'red' },
			{ ladder },
			{ on: true, ladder: [{ name: { en: 'New' } }] },
			{ on: true, ladder: [{ name: { en: 'New' }, min: 1.5 }] },
			{ on: true, ladder: [{ name: { fr: 'Nouveau' }, min: 0 }] },
			{ on: true, ladder: [{ name: { en: 'New' }, min: 0, icon: 'x' }] }
		])
			expect(validate(forumSettingsSchema, { ...body, ranks: bad })).not.toEqual([]);
	});

	it('caps the ladder at 10 rungs, a name at 40 characters, and the points at 0 or more', () => {
		const r = (forumSettingsSchema as any).properties.ranks.properties.ladder;
		expect(r.maxItems).toBe(10);
		expect(r.items.properties.name.properties.en.maxLength).toBe(40);
		expect(r.items.properties.name.properties.ar.maxLength).toBe(40);
		expect(r.items.properties.min).toMatchObject({ type: 'integer', minimum: 0 });
	});
});

describe('a thread’s event in the thread schema', () => {
	const s = buildThreadSchema(job) as any;
	const start = Date.UTC(2026, 11, 24, 18);
	const thread = (event: unknown) => ({ title: 'T', body: 'B', fields: { salary: 1 }, event });

	it('takes none, and an event with its times, zone, place, link and until', () => {
		expect(validate(s, thread(null))).toEqual([]);
		expect(
			validate(
				s,
				thread({ start, end: start + 1, tz: 'UTC', location: 'Hall', link: null, until: start + 1 })
			)
		).toEqual([]);
	});

	it('refuses one without a start, zone or until, with a text start, or with another key', () => {
		for (const bad of [
			{ tz: 'UTC', until: start },
			{ start, until: start },
			{ start, tz: 'UTC' },
			{ start: 'soon', tz: 'UTC', until: start },
			{ start, tz: 'UTC', until: start, colour: 'red' }
		])
			expect(validate(s, thread(bad))).not.toEqual([]);
		expect(s.properties.event.properties.location.maxLength).toBe(200);
	});
});
