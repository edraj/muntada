import { describe, expect, it } from 'vitest';
import { buildRolePermissions } from './customRoles';
import {
	DUPLICATE_FIELDS,
	duplicateOf,
	markChanges,
	markOf,
	mayPointTo,
	pickOriginals,
	PICKER_SHOWN,
	threadLinkOf,
	unmarkChanges
} from './duplicates';
import { toThread } from './mappers';
import { buildPermissions } from './permissions';
import { TIER_KEYS } from './tiers';
import type { Thread, TierKey } from './types';
import { wikiRestrictedFields } from './wiki';

const OF = { category: 'general', shortname: 'orig1', title: 'How do I bake bread' };

function thread(
	shortname: string,
	o: { title?: string; category?: string; tier?: TierKey; at?: number; body?: object } = {}
): Thread {
	const tier = o.tier ?? 'pub';
	const category = o.category ?? 'general';
	return toThread({
		resource_type: 'content',
		shortname,
		subpath: `/c/${tier}/${category}`,
		uuid: shortname,
		attributes: {
			owner_shortname: 'ann',
			created_at: new Date(o.at ?? 0).toISOString().replace('Z', ''),
			payload: {
				schema_shortname: 'thread_discussion',
				body: { title: o.title ?? shortname, body: '', ...o.body }
			}
		}
	} as never);
}

describe('duplicateOf', () => {
	it('reads a well-formed mark, and nothing else', () => {
		expect(duplicateOf(OF)).toEqual(OF);
		expect(duplicateOf({ ...OF, extra: 1 })).toEqual(OF);
		// a missing title reads as none (the banner shows the shortname)
		expect(duplicateOf({ category: 'general', shortname: 'orig1' })).toEqual({
			category: 'general',
			shortname: 'orig1',
			title: ''
		});
		for (const bad of [
			null,
			undefined,
			'general/orig1',
			[OF],
			{ ...OF, category: 'Not A Key' },
			{ ...OF, category: '../x' },
			{ ...OF, shortname: '' },
			{ ...OF, shortname: 'a/b' },
			{ ...OF, shortname: 3 }
		])
			expect(duplicateOf(bad), JSON.stringify(bad)).toBeNull();
		expect(duplicateOf({ ...OF, title: 'x'.repeat(400) })?.title).toHaveLength(300);
	});

	it('is what toThread keeps of a stored body, with the lock flag only beside a mark', () => {
		expect(thread('a', { body: { duplicate_of: OF, duplicate_locked: true } }).body).toMatchObject({
			duplicate_of: OF,
			duplicate_locked: true
		});
		const plain = thread('b').body;
		expect('duplicate_of' in plain).toBe(false);
		expect('duplicate_locked' in plain).toBe(false);
		const bad = thread('c', { body: { duplicate_of: 'x', duplicate_locked: true } }).body;
		expect(bad.duplicate_of).toBeUndefined();
		expect(bad.duplicate_locked).toBeUndefined();
	});

	it('markOf keeps the original’s place and title', () => {
		expect(markOf(thread('orig1', { title: 'How do I bake bread' }))).toEqual(OF);
	});
});

describe('markChanges and unmarkChanges', () => {
	it('a mark locks an open thread and remembers that it did; unmarking unlocks it', () => {
		const marked = markChanges({ title: 'T', locked: false }, OF);
		expect(marked).toEqual({ duplicate_of: OF, locked: true, duplicate_locked: true });
		expect(unmarkChanges({ ...marked })).toEqual({
			duplicate_of: null,
			duplicate_locked: null,
			locked: false
		});
	});

	it('a lock staff made stays theirs: the mark leaves it, and unmarking keeps it', () => {
		const marked = markChanges({ title: 'T', locked: true }, OF);
		expect(marked).toEqual({ duplicate_of: OF, locked: true, duplicate_locked: null });
		expect(unmarkChanges({ locked: true, duplicate_of: OF })).toEqual({
			duplicate_of: null,
			duplicate_locked: null
		});
	});

	it('a re-mark keeps the mark’s own lock', () => {
		const other = { ...OF, shortname: 'orig2' };
		expect(markChanges({ locked: true, duplicate_locked: true, duplicate_of: OF }, other)).toEqual({
			duplicate_of: other,
			locked: true,
			duplicate_locked: true
		});
	});
});

describe('mayPointTo', () => {
	it('lets everyone who reads the duplicate read the original', () => {
		const at = (category: string, tier: TierKey) => ({ category, tier });
		// the same category, always (a private one too)
		expect(mayPointTo(at('vault', 'priv'), at('vault', 'priv'))).toBe(true);
		// public into public or members-only is fine the other way round only
		expect(mayPointTo(at('lounge', 'mem'), at('general', 'pub'))).toBe(true);
		expect(mayPointTo(at('general', 'pub'), at('lounge', 'mem'))).toBe(false);
		expect(mayPointTo(at('general', 'pub'), at('news', 'pubstaff'))).toBe(true);
		expect(mayPointTo(at('team', 'staff'), at('lounge', 'memreply'))).toBe(true);
		expect(mayPointTo(at('lounge', 'mem'), at('team', 'staff'))).toBe(false);
		// a private category only within itself
		expect(mayPointTo(at('vault', 'priv'), at('general', 'pub'))).toBe(false);
		expect(mayPointTo(at('general', 'pub'), at('vault', 'priv'))).toBe(false);
		expect(mayPointTo(at('vault', 'priv'), at('other', 'priv'))).toBe(false);
		for (const t of TIER_KEYS) expect(mayPointTo(at('x', t), at('x', t))).toBe(true);
	});
});

describe('pickOriginals', () => {
	const dup = thread('dup', { title: 'bread bread' });
	const all = () => true;

	it('ranks by the words the title holds, then newest; never itself, deleted or a duplicate', () => {
		const hits = [
			thread('dup', { title: 'bread bread' }),
			thread('one', { title: 'Bread', at: 3 }),
			thread('two', { title: 'Bread and yeast', at: 1 }),
			thread('old', { title: 'Yeast', at: 0 }),
			thread('new', { title: 'Yeast', at: 9 }),
			thread('gone', { title: 'Bread yeast', body: { deleted: true } }),
			thread('copy', { title: 'Bread yeast', body: { duplicate_of: OF } }),
			thread('one', { title: 'Bread', at: 3 })
		];
		expect(pickOriginals(hits, dup, ['bread', 'yeast'], all).map((t) => t.shortname)).toEqual([
			'two',
			'new',
			'one',
			'old'
		]);
	});

	it('keeps only the allowed, at most PICKER_SHOWN', () => {
		const hits = Array.from({ length: 20 }, (_, i) => thread(`t${i}`, { at: i }));
		expect(pickOriginals(hits, dup, [], all)).toHaveLength(PICKER_SHOWN);
		expect(
			pickOriginals(hits, dup, [], (t) => t.shortname !== 't19').map((t) => t.shortname)[0]
		).toBe('t18');
	});
});

describe('threadLinkOf', () => {
	it('reads the forum’s own thread links, with or without the site', () => {
		expect(threadLinkOf('https://forum.example/t/general/abc123')).toEqual({
			category: 'general',
			shortname: 'abc123'
		});
		expect(threadLinkOf(' /forum/t/general/abc123?x=1#r9 ')).toEqual({
			category: 'general',
			shortname: 'abc123'
		});
		const ar = encodeURIComponent('سؤال');
		expect(threadLinkOf(`/t/general/${ar}`)).toEqual({ category: 'general', shortname: 'سؤال' });
		for (const no of [
			'bread',
			'/c/general',
			'/t/general',
			'/t/Bad Key/x',
			'/t/general/a%2Fb',
			'/t/%E0/x'
		])
			expect(threadLinkOf(no), no).toBeNull();
	});
});

describe('who may write the mark', () => {
	const perms = buildPermissions('montada');
	const by = (n: string) => perms.find((p) => p.shortname === `montada_${n}`)!;

	it('no member grant that writes threads lets it through', () => {
		for (const n of [
			'member_post',
			'member_reply',
			'member_own',
			'member_pending',
			'member_scheduled'
		])
			for (const f of DUPLICATE_FIELDS) expect(by(n).restricted_fields, n).toContain(f);
		// the wiki editors' grant derives from the thread schema
		for (const f of DUPLICATE_FIELDS) expect(wikiRestrictedFields()).toContain(f);
	});

	it('every member grant that creates or updates content refuses it', () => {
		const writers = perms.filter(
			(p) =>
				p.shortname.startsWith('montada_member_') &&
				p.resource_types.includes('content') &&
				p.actions.some((a) => a === 'create' || a === 'update') &&
				(p.subpaths.montada ?? []).some(
					(s) =>
						s === 'c' || s.startsWith('c/') || s.startsWith('pending') || s.startsWith('scheduled')
				)
		);
		expect(writers.length).toBeGreaterThanOrEqual(5);
		for (const p of writers)
			for (const f of DUPLICATE_FIELDS) expect(p.restricted_fields, p.shortname).toContain(f);
	});

	it('a custom role’s Reply and Start refuse it; Moderate writes it', () => {
		const { permissions } = buildRolePermissions('montada', {
			key: 'rdupcheck',
			name: { en: 'x' },
			powers: { a: 'reply', b: 'start', c: 'moderate' }
		});
		const of = (power: string) => permissions.find((p) => p.shortname.endsWith(`_${power}`))!;
		const [reply, start, mod] = [of('reply'), of('start'), of('mod')];
		for (const f of DUPLICATE_FIELDS) {
			expect(reply.restricted_fields).toContain(f);
			expect(start.restricted_fields).toContain(f);
			expect(mod.restricted_fields).not.toContain(f);
		}
	});
});
