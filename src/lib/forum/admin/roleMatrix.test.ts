import { describe, expect, it } from 'vitest';
import { isolate } from '$lib/forum/badges/display';
import type { Category, CustomRole, Power, TierKey } from '$lib/model/types';
import {
	categoryRoleRows,
	countSummary,
	levelLines,
	promptSummary,
	roleSummary,
	roleWarnings,
	setColumn,
	setPower
} from './roleMatrix';

/** The en copy the helpers use, with `{x}` filled in (a stand-in for svelte-i18n's `$_`). */
const EN: Record<string, string> = {
	'roles.prompt_summary': '{name}: {powers}',
	'roles.prompt_read': 'read {categories}',
	'roles.prompt_reply': 'reply in {categories}',
	'roles.prompt_start': 'start threads in {categories}',
	'roles.prompt_moderate': 'moderate {categories}',
	'roles.prompt_none': 'no categories',
	'roles.summary_read': 'Reads {count}',
	'roles.summary_reply': 'replies in {count}',
	'roles.summary_start': 'starts threads in {count}',
	'roles.summary_moderate': 'moderates {count}',
	'roles.summary_none': 'No categories'
};
const t = (key: string, values?: Record<string, unknown>) =>
	(EN[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(values?.[k] ?? `{${k}}`));

const cat = (key: string, tier: TierKey, name: Category['name']): Category => ({
	key,
	name,
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 0,
	parent: null,
	post_types: [],
	tier
});

describe('setPower', () => {
	it('ticking a box ticks the ones before it; unticking one unticks the ones after it', () => {
		expect(setPower({}, 'a', 'start', true)).toEqual({ a: 'start' });
		expect(setPower({ a: 'moderate' }, 'a', 'reply', false)).toEqual({ a: 'read' });
		expect(setPower({ a: 'reply' }, 'a', 'read', false)).toEqual({});
		expect(setPower({ a: 'read' }, 'a', 'start', false)).toEqual({ a: 'read' });
	});

	it('ticking a box the level already reaches changes nothing', () => {
		expect(setPower({ a: 'moderate' }, 'a', 'read', true)).toEqual({ a: 'moderate' });
		expect(setPower({ a: 'reply' }, 'a', 'reply', true)).toEqual({ a: 'reply' });
	});

	it('leaves the other categories and the input alone', () => {
		const before: Record<string, Power> = { a: 'read', b: 'moderate' };
		expect(setPower(before, 'a', 'moderate', true)).toEqual({ a: 'moderate', b: 'moderate' });
		expect(setPower(before, 'b', 'start', false)).toEqual({ a: 'read', b: 'reply' });
		expect(before).toEqual({ a: 'read', b: 'moderate' });
	});

	it('keeps a category named like an object property an own key', () => {
		const out = setPower({}, '__proto__', 'read', true);
		expect(Object.hasOwn(out, '__proto__')).toBe(true);
		expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
		expect(setPower(out, '__proto__', 'read', false)).toEqual({});
	});
});

describe('setColumn', () => {
	it('ticks a column for every category, raising each level to it at least', () => {
		expect(setColumn({ a: 'moderate' }, ['a', 'b', 'c'], 'reply', true)).toEqual({
			a: 'moderate',
			b: 'reply',
			c: 'reply'
		});
	});

	it('unticks a column for every category, leaving those below it alone', () => {
		expect(setColumn({ a: 'moderate', b: 'read', x: 'start' }, ['a', 'b'], 'reply', false)).toEqual(
			{ a: 'read', b: 'read', x: 'start' }
		);
		expect(setColumn({ a: 'start', b: 'read' }, ['a', 'b'], 'read', false)).toEqual({});
	});
});

describe('roleSummary', () => {
	it('roleSummary counts each category once, at its level', () => {
		const s = roleSummary({ a: 'read', b: 'moderate', c: 'read', d: 'start' }, [
			'd',
			'c',
			'b',
			'a'
		]);
		expect(s).toEqual({ read: ['c', 'a'], reply: [], start: ['d'], moderate: ['b'] });
	});

	it('lists categories missing from the order after the others, by key', () => {
		expect(roleSummary({ z: 'read', y: 'read', a: 'read' }, ['a'])).toEqual({
			read: ['a', 'y', 'z'],
			reply: [],
			start: [],
			moderate: []
		});
	});

	it('is empty for a role with no categories', () => {
		expect(roleSummary({}, ['a'])).toEqual({ read: [], reply: [], start: [], moderate: [] });
	});
});

describe('countSummary', () => {
	it('says how many categories each level has, the empty levels left out', () => {
		const s = roleSummary(
			{ a: 'read', b: 'read', c: 'read', d: 'start', e: 'moderate', f: 'moderate' },
			['a', 'b', 'c', 'd', 'e', 'f']
		);
		expect(countSummary(s, 'en', t)).toBe('Reads 3 · starts threads in 1 · moderates 2');
	});

	it('starts with a capital letter when the role reads nothing at Read only', () => {
		expect(countSummary(roleSummary({ a: 'moderate' }, ['a']), 'en', t)).toBe('Moderates 1');
	});

	it('says so for a role with no categories', () => {
		expect(countSummary(roleSummary({}, []), 'en', t)).toBe('No categories');
	});
});

describe('promptSummary', () => {
	const cats = [
		cat('lounge', 'priv', { en: "Founders' lounge", ar: 'استراحة المؤسسين' }),
		cat('news', 'pubstaff', { en: 'Announcements', ar: 'الإعلانات' }),
		cat('help', 'pub', { en: 'Help' })
	];

	it('names the role, then each level with its categories, in ladder order', () => {
		const out = promptSummary(
			{ name: { en: 'Founders', ar: 'المؤسسون' }, powers: { news: 'start', lounge: 'read' } },
			cats,
			'en',
			t
		);
		expect(out).toBe(
			`${isolate('Founders')}: read ${isolate("Founders' lounge")} · start threads in ${isolate('Announcements')}`
		);
	});

	it('lists several categories of one level as a list in the UI language', () => {
		const out = promptSummary(
			{ name: { en: 'Mods' }, powers: { news: 'moderate', lounge: 'moderate', help: 'moderate' } },
			cats,
			'en',
			t
		);
		expect(out).toBe(
			`${isolate('Mods')}: moderate ${isolate("Founders' lounge")}, ${isolate('Announcements')}, and ${isolate('Help')}`
		);
	});

	it('promptSummary falls back to the other language for a role or category named in one language only', () => {
		const ar = promptSummary(
			{ name: { en: 'Founders' }, powers: { help: 'reply' } },
			cats,
			'ar',
			t
		);
		expect(ar).toContain(isolate('Founders'));
		expect(ar).toContain(isolate('Help'));
		const en = promptSummary(
			{ name: { ar: 'المؤسسون' }, powers: { lounge: 'read' } },
			[cat('lounge', 'priv', { ar: 'استراحة المؤسسين' })],
			'en',
			t
		);
		expect(en).toBe(`${isolate('المؤسسون')}: read ${isolate('استراحة المؤسسين')}`);
	});

	it('never shows an empty label: a category with no name in either language shows its key', () => {
		const out = promptSummary({ name: { en: 'X' }, powers: { gone: 'read' } }, cats, 'en', t);
		expect(out).toBe(`${isolate('X')}: read ${isolate('gone')}`);
	});

	it('says so for a role with no categories', () => {
		expect(promptSummary({ name: { en: 'Empty' }, powers: {} }, cats, 'en', t)).toBe(
			`${isolate('Empty')}: no categories`
		);
	});
});

describe('levelLines', () => {
	it("gives each level with categories its names, in the categories' order", () => {
		const cats = [cat('b', 'pub', { en: 'Bee' }), cat('a', 'mem', { ar: 'أ' })];
		expect(levelLines({ a: 'read', b: 'read', c: 'moderate' }, cats, 'en')).toEqual([
			{ power: 'read', categories: `${isolate('Bee')} and ${isolate('أ')}` },
			{ power: 'moderate', categories: isolate('c') }
		]);
		expect(levelLines({}, cats, 'en')).toEqual([]);
	});
});

describe('roleWarnings', () => {
	const refs = (n: number, tier: TierKey, prefix: string) =>
		Array.from({ length: n }, (_, i) => ({ key: `${prefix}${i}`, tier }));

	it('roleWarnings: publishByMove on Moderate in any category not everyone reads; manyScopes past 16 staff or priv categories', () => {
		const cats = [
			{ key: 'p', tier: 'priv' as const },
			{ key: 's', tier: 'staff' as const },
			{ key: 'm', tier: 'mem' as const },
			{ key: 'ms', tier: 'memstaff' as const },
			{ key: 'u', tier: 'pub' as const },
			{ key: 'us', tier: 'pubstaff' as const }
		];
		const warns = (powers: Record<string, Power>) => roleWarnings(powers, cats).publishByMove;
		// Moderate alone on one category not everyone reads: its threads can be moved to the
		// same key's folder in a public tier (the role's grants cover all six tiers)
		for (const k of ['p', 's', 'm', 'ms']) expect(warns({ [k]: 'moderate' }), k).toBe(true);
		expect(warns({ p: 'moderate', u: 'moderate' })).toBe(true);
		// Moderate only where everyone reads already, or a lower power anywhere: nothing to publish
		expect(warns({ u: 'moderate', us: 'moderate' })).toBe(false);
		expect(warns({ p: 'start', s: 'start', m: 'start', ms: 'start', u: 'moderate' })).toBe(false);
		// a category the list lacks is left out
		expect(warns({ gone: 'moderate' })).toBe(false);

		const many = [...refs(10, 'staff', 's'), ...refs(7, 'priv', 'p'), ...refs(20, 'mem', 'm')];
		const powers = (keys: string[]) =>
			Object.fromEntries(keys.map((k) => [k, 'read' as Power])) as Record<string, Power>;
		const sixteen = many.slice(0, 16).map((c) => c.key);
		expect(roleWarnings(powers(sixteen), many).manyScopes).toBe(false);
		expect(roleWarnings(powers([...sixteen, 'p6']), many).manyScopes).toBe(true);
		// member-tier categories don't count: members read those tiers whole
		expect(
			roleWarnings(powers([...sixteen, ...refs(20, 'mem', 'm').map((c) => c.key)]), many).manyScopes
		).toBe(false);
	});

	it('ignores categories it does not know', () => {
		expect(roleWarnings({ gone: 'moderate', p: 'start' }, [{ key: 'p', tier: 'priv' }])).toEqual({
			publishByMove: false,
			manyScopes: false
		});
	});
});

describe('categoryRoleRows', () => {
	const role = (key: string, over: Partial<CustomRole> = {}): CustomRole => ({
		key,
		name: { en: `Role ${key}` },
		description: {},
		powers: {},
		applied: {},
		...over
	});
	const applied = (key: string, powers: Record<string, Power>, over: Partial<CustomRole> = {}) =>
		role(key, { powers, applied: { ...powers }, ...over });

	it('lists the roles that give the category a level, leaving out the others and retired ones', () => {
		const rows = categoryRoleRows(
			[
				applied('r1', { qa: 'read' }),
				applied('r2', { other: 'start' }),
				applied('r3', {}),
				applied('r4', { qa: 'reply' }, { retired: true })
			],
			'qa'
		);
		expect(rows).toEqual([
			{ key: 'r1', name: { en: 'Role r1' }, level: 'read', notApplied: false }
		]);
	});

	it('orders the strongest level first (moderate, start, reply, read), then by key', () => {
		const rows = categoryRoleRows(
			[
				applied('rb', { qa: 'read' }),
				applied('rd', { qa: 'reply' }),
				applied('ra', { qa: 'read' }),
				applied('rc', { qa: 'moderate' }),
				applied('re', { qa: 'start' })
			],
			'qa'
		);
		expect(rows.map((r) => [r.key, r.level])).toEqual([
			['rc', 'moderate'],
			['re', 'start'],
			['rd', 'reply'],
			['ra', 'read'],
			['rb', 'read']
		]);
	});

	it('marks a role Not applied when its applied level here differs, or it was never applied', () => {
		const rows = categoryRoleRows(
			[
				role('r1', { powers: { qa: 'start' }, applied: { qa: 'read' } }),
				role('r2', { powers: { qa: 'read' }, applied: null }),
				applied('r3', { qa: 'read' }),
				applied('r4', { qa: 'read' }, { ceiling: { qa: 'reply' } })
			],
			'qa'
		);
		expect(Object.fromEntries(rows.map((r) => [r.key, r.notApplied]))).toEqual({
			r1: true,
			r2: true,
			r3: false,
			r4: true
		});
	});

	it('is empty for a category not saved yet', () => {
		expect(categoryRoleRows([applied('r1', { '': 'read', qa: 'read' })], '')).toEqual([]);
	});

	it("a category key shaped like __proto__ is a role's own key, never its prototype", () => {
		expect(categoryRoleRows([applied('r1', { qa: 'read' })], '__proto__')).toEqual([]);
		expect(
			categoryRoleRows([applied('r1', { constructor: 'reply' as Power })], 'constructor')
		).toEqual([{ key: 'r1', name: { en: 'Role r1' }, level: 'reply', notApplied: false }]);
	});
});
