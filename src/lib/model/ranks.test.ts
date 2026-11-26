import { describe, expect, it } from 'vitest';
import {
	ACCEPTED_POINTS,
	RANKS_MAX,
	blankRanks,
	defaultLadder,
	normalizeRanks,
	pointsOf,
	rankFor,
	rankName,
	ranksErrors,
	ranksShown,
	sortLadder,
	storedRanks,
	type Rank
} from './ranks';

const rung = (min: number, en = `R${min}`, ar?: string): Rank => ({
	name: ar === undefined ? { en } : { en, ar },
	min
});

describe('the default ladder', () => {
	it('is the five rungs of the design, fewest points first, named in both languages', () => {
		expect(defaultLadder()).toEqual([
			{ name: { en: 'Newcomer', ar: 'جديد' }, min: 0 },
			{ name: { en: 'Member', ar: 'عضو' }, min: 10 },
			{ name: { en: 'Regular', ar: 'نشيط' }, min: 50 },
			{ name: { en: 'Veteran', ar: 'مخضرم' }, min: 250 },
			{ name: { en: 'Pillar', ar: 'ركيزة' }, min: 1000 }
		]);
		expect(ranksErrors({ on: true, ladder: defaultLadder() })).toEqual([]);
	});

	it('a new setting starts off, with the default ladder; a fresh copy each time', () => {
		const a = blankRanks();
		expect(a).toEqual({ on: false, ladder: defaultLadder() });
		a.ladder[0].min = 5;
		expect(blankRanks().ladder[0].min).toBe(0);
	});
});

describe('normalizeRanks', () => {
	it('reads nothing stored (or not an object) as none', () => {
		for (const raw of [undefined, null, 'on', 3, []]) expect(normalizeRanks(raw)).toBeNull();
	});

	it('reads a missing ladder (dmart leaves [] out) as empty, and a missing switch as off', () => {
		expect(normalizeRanks({})).toEqual({ on: false, ladder: [] });
		expect(normalizeRanks({ on: true })).toEqual({ on: true, ladder: [] });
	});

	it('sorts the rungs and keeps a name in one language', () => {
		expect(
			normalizeRanks({ on: true, ladder: [rung(50), { name: { ar: 'جديد' }, min: 0 }] })
		).toEqual({ on: true, ladder: [{ name: { ar: 'جديد' }, min: 0 }, rung(50)] });
	});

	it('drops what a save refuses, so one bad body never blocks every later save', () => {
		const r = normalizeRanks({
			on: true,
			ladder: [
				rung(0),
				{ name: {}, min: 5 },
				{ name: { en: '  ' }, min: 6 },
				rung(-1),
				rung(1.5),
				{ name: { en: 'x' }, min: '7' },
				rung(0, 'Again'),
				{ name: { en: 'y'.repeat(60), ar: ' ' }, min: 9 },
				'junk',
				...Array.from({ length: 12 }, (_, i) => rung(100 + i))
			]
		});
		expect(r?.ladder.map((x) => x.min)).toEqual([0, 9, 100, 101, 102, 103, 104, 105, 106, 107]);
		expect(r?.ladder[1].name).toEqual({ en: 'y'.repeat(40) });
		expect(r?.ladder).toHaveLength(RANKS_MAX);
		expect(ranksErrors(r)).toEqual([]);
	});
});

describe('ranksErrors', () => {
	const ok = { on: true, ladder: [rung(0), rung(10)] };

	it('takes none, an off setting with no rungs, and a good ladder', () => {
		expect(ranksErrors(null)).toEqual([]);
		expect(ranksErrors({ on: false, ladder: [] })).toEqual([]);
		expect(ranksErrors(ok)).toEqual([]);
	});

	it('refuses showing an empty ladder, and more than 10 rungs', () => {
		expect(ranksErrors({ on: true, ladder: [] })).toEqual(['ranks.err_empty']);
		const eleven = Array.from({ length: 11 }, (_, i) => rung(i));
		expect(ranksErrors({ on: false, ladder: eleven })).toEqual(['ranks.err_too_many']);
	});

	it('refuses a rung without a name, a long name, a bad number and two rungs at the same points', () => {
		expect(ranksErrors({ on: true, ladder: [{ name: { en: ' ', ar: '' }, min: 0 }] })).toEqual([
			'ranks.err_name'
		]);
		expect(ranksErrors({ on: true, ladder: [rung(0, 'x'.repeat(41))] })).toEqual([
			'ranks.err_name_long'
		]);
		for (const min of [-1, 1.5, NaN, null, undefined, 1e10])
			expect(
				ranksErrors({ on: true, ladder: [{ name: { en: 'a' }, min: min as number }] })
			).toEqual(['ranks.err_min']);
		expect(ranksErrors({ on: true, ladder: [rung(5, 'a'), rung(5, 'b')] })).toEqual([
			'ranks.err_min_twice'
		]);
	});
});

describe('storedRanks', () => {
	it('trims the names, leaves an empty language out and sorts the rungs', () => {
		expect(
			storedRanks({
				on: true,
				ladder: [
					{ name: { en: ' Pro ', ar: '' }, min: 100 },
					{ name: { en: 'New', ar: ' جديد ' }, min: 0 }
				]
			})
		).toEqual({
			on: true,
			ladder: [
				{ name: { en: 'New', ar: 'جديد' }, min: 0 },
				{ name: { en: 'Pro' }, min: 100 }
			]
		});
	});
});

describe('which rank shows', () => {
	const ladder = defaultLadder();

	it('shows only while on with a rung', () => {
		expect(ranksShown(null)).toBe(false);
		expect(ranksShown({ on: false, ladder })).toBe(false);
		expect(ranksShown({ on: true, ladder: [] })).toBe(false);
		expect(ranksShown({ on: true, ladder })).toBe(true);
	});

	it('points: a post is worth 1, an accepted answer 10', () => {
		expect(ACCEPTED_POINTS).toBe(10);
		expect(pointsOf(7, 0)).toBe(7);
		expect(pointsOf(7, 2)).toBe(27);
	});

	it('the highest rung reached; none below the lowest', () => {
		expect(rankFor(0, ladder)?.name.en).toBe('Newcomer');
		expect(rankFor(9, ladder)?.name.en).toBe('Newcomer');
		expect(rankFor(10, ladder)?.name.en).toBe('Member');
		expect(rankFor(249, ladder)?.name.en).toBe('Regular');
		expect(rankFor(5000, ladder)?.name.en).toBe('Pillar');
		expect(rankFor(3, [rung(5)])).toBeNull();
		// the order it is given in does not matter
		expect(rankFor(60, [...ladder].reverse())?.name.en).toBe('Regular');
	});

	it('names it in the reader’s language, else the other one', () => {
		expect(rankName(ladder[2], 'ar')).toBe('نشيط');
		expect(rankName(ladder[2], 'en')).toBe('Regular');
		expect(rankName({ name: { en: 'Only' }, min: 0 }, 'ar')).toBe('Only');
		expect(rankName({ name: { ar: 'فقط' }, min: 0 }, 'en')).toBe('فقط');
	});

	it('sortLadder keeps equal rungs in their order', () => {
		expect(sortLadder([rung(5, 'b'), rung(0, 'a'), rung(5, 'c')]).map((r) => r.name.en)).toEqual([
			'a',
			'b',
			'c'
		]);
	});
});
