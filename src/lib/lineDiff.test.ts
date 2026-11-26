import { describe, expect, it } from 'vitest';
import { MAX_DIFF_CELLS, hasChanges, lineDiff, splitLines, type DiffLine } from './lineDiff';

/** A diff as compact strings: '  kept', '+ added', '- removed'. */
const show = (d: DiffLine[]) =>
	d.map((l) => `${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '} ${l.text}`);

describe('splitLines', () => {
	it('splits on any line ending; an empty text has no lines', () => {
		expect(splitLines('a\nb\r\nc\rd')).toEqual(['a', 'b', 'c', 'd']);
		expect(splitLines('a\n')).toEqual(['a', '']);
		expect(splitLines('')).toEqual([]);
	});
});

describe('lineDiff', () => {
	it('marks nothing between equal texts', () => {
		const d = lineDiff('a\nb', 'a\nb');
		expect(show(d)).toEqual(['  a', '  b']);
		expect(hasChanges(d)).toBe(false);
	});

	it('marks a changed line as removed then added, in place', () => {
		expect(show(lineDiff('one\ntwo\nthree', 'one\n2\nthree'))).toEqual([
			'  one',
			'- two',
			'+ 2',
			'  three'
		]);
	});

	it('finds added and removed lines around kept ones (longest common subsequence)', () => {
		const d = lineDiff('a\nb\nc\nd\ne', 'a\nc\nx\nd\ne\nf');
		expect(show(d)).toEqual(['  a', '- b', '  c', '+ x', '  d', '  e', '+ f']);
		expect(hasChanges(d)).toBe(true);
	});

	it('from and to an empty text', () => {
		expect(show(lineDiff('', 'a\nb'))).toEqual(['+ a', '+ b']);
		expect(show(lineDiff('a\nb', ''))).toEqual(['- a', '- b']);
		expect(lineDiff('', '')).toEqual([]);
	});

	it('keeps repeated and blank lines apart', () => {
		expect(show(lineDiff('x\n\nx', 'x\nx\n\nx'))).toEqual(['  x', '+ x', '  ', '  x']);
	});

	it('shows a middle too large to compare as all removed, then all added', () => {
		// a0, shared, a1, shared, … against b0, shared, b1, …: compared, every "shared" would be kept
		const middle = (p: string, n: number) =>
			Array.from({ length: n }, (_, i) => `${p}${i}`).flatMap((l, i) => (i ? ['shared', l] : [l]));
		const n = Math.ceil(Math.sqrt(MAX_DIFF_CELLS) / 2) + 1;
		const before = ['top', ...middle('a', n), 'end'];
		const after = ['top', ...middle('b', n), 'end'];
		const m = before.length - 2;
		expect(m * m).toBeGreaterThan(MAX_DIFF_CELLS);
		const d = lineDiff(before.join('\n'), after.join('\n'));
		expect(d).toHaveLength(2 * m + 2);
		expect(d[0]).toEqual({ kind: 'same', text: 'top' });
		expect(d.slice(1, m + 1)).toEqual(before.slice(1, -1).map((text) => ({ kind: 'del', text })));
		expect(d.slice(m + 1, -1)).toEqual(after.slice(1, -1).map((text) => ({ kind: 'add', text })));
		expect(d.at(-1)).toEqual({ kind: 'same', text: 'end' });
		// under the cap, the same kind of texts are compared: the shared lines are kept
		const small = lineDiff(
			['top', ...middle('a', 3), 'end'].join('\n'),
			['top', ...middle('b', 3), 'end'].join('\n')
		);
		expect(small.filter((l) => l.kind === 'same').map((l) => l.text)).toEqual([
			'top',
			'shared',
			'shared',
			'end'
		]);
	});

	it('still compares a long text with a small change (shared start and end set aside)', () => {
		const lines = Array.from({ length: 100_000 }, (_, i) => `line ${i}`);
		const after = [...lines];
		after[50_000] = 'changed';
		const d = lineDiff(lines.join('\n'), after.join('\n'));
		expect(d.filter((l) => l.kind !== 'same')).toEqual([
			{ kind: 'del', text: 'line 50000' },
			{ kind: 'add', text: 'changed' }
		]);
	});
});
