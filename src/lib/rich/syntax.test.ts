import { describe, expect, it } from 'vitest';
import {
	blockMath,
	blockMathStart,
	inlineMath,
	inlineMathEnd,
	maskMath,
	withoutMath
} from './syntax';

const tex = (src: string) => inlineMath(src)?.tex ?? null;

describe('inline math (Pandoc rules)', () => {
	it('reads $…$ and $$…$$', () => {
		expect(inlineMath('$x^2$ rest')).toEqual({ raw: '$x^2$', tex: 'x^2', display: false });
		expect(inlineMath('$$\\sum_i i$$ rest')).toEqual({
			raw: '$$\\sum_i i$$',
			tex: '\\sum_i i',
			display: true
		});
	});

	it('keeps prices as text: no space after the opening $, none before the closing one', () => {
		expect(tex('$5 and $10')).toBeNull();
		expect(tex('$ x$')).toBeNull();
		expect(tex('$x $')).toBeNull();
		// a space before a `$` ends the attempt (Pandoc), even with a later closer
		expect(tex('$a $b$')).toBeNull();
		expect(tex('$b$')).toBe('b');
	});

	it('needs the closing $ not followed by a digit', () => {
		expect(tex('$x$5')).toBeNull();
		expect(tex('$x$, then')).toBe('x');
		expect(tex('$5 and 10$')).toBe('5 and 10');
	});

	it('keeps escaped dollars inside, and an escaped $ never closes', () => {
		expect(tex('$a\\$b$')).toBe('a\\$b');
		expect(tex('$\\$$')).toBe('\\$');
		expect(tex('$a\\$')).toBeNull();
	});

	it('is text when a backtick is inside (a code span wins)', () => {
		expect(tex('$5 and `echo a$` x$')).toBeNull();
		expect(tex('$$a `b` c$$')).toBeNull();
	});

	it('spans lines of a paragraph, not a blank line', () => {
		expect(tex('$a\nb$')).toBe('a\nb');
		expect(tex('$a\n\nb$')).toBeNull();
		expect(tex('$$a\n\nb$$')).toBeNull();
	});

	it('needs something between the delimiters', () => {
		expect(tex('$$')).toBeNull();
		expect(tex('$$  $$')).toBeNull();
		expect(tex('$')).toBeNull();
	});

	it('finds the end at an offset', () => {
		expect(inlineMathEnd('see $x$ here', 4)).toBe(7);
		expect(inlineMathEnd('see $x$ here', 0)).toBe(-1);
	});
});

describe('display blocks', () => {
	it('reads a $$ block on its own lines, and one on a single line', () => {
		expect(blockMath('$$\nx = 1\n$$\nafter')).toEqual({
			raw: '$$\nx = 1\n$$\n',
			tex: '\nx = 1\n',
			display: true
		});
		expect(blockMath('  $$x$$  ')?.tex).toBe('x');
	});

	it('is no block with text after the closing $$, a blank line inside, or 4 spaces in', () => {
		expect(blockMath('$$x$$ and more')).toBeNull();
		expect(blockMath('$$\nx\n\ny\n$$')).toBeNull();
		expect(blockMath('    $$x$$')).toBeNull();
		expect(blockMath('$$\nx')).toBeNull();
	});

	it('keeps lines that would be lists or headings inside the block', () => {
		expect(blockMath('$$\na\n- b\n# c\n$$')?.tex).toBe('\na\n- b\n# c\n');
	});

	it('starts on a later line of a paragraph only where a block reads', () => {
		expect(blockMathStart('para\n$$\nx\n$$\n')).toBe(5);
		expect(blockMathStart('para\n$$x$$ more\n')).toBeUndefined();
		// never mid-line: marked hands over the paragraph from its second character
		expect(blockMathStart('$$x$$')).toBeUndefined();
	});
});

describe('maskMath', () => {
	it('masks the inside of each formula, delimiters kept, length unchanged', () => {
		const src = '*x $a*b$ y* $$c_d$$ $5 and $10';
		const out = maskMath(src);
		expect(out).toBe('*x $aaa$ y* $$aaa$$ $5 and $10');
		expect(out).toHaveLength(src.length);
	});

	it('leaves text without formulas alone', () => {
		expect(maskMath('a *b* c')).toBe('a *b* c');
		expect(maskMath('costs $5')).toBe('costs $5');
	});
});

describe('withoutMath', () => {
	it('drops each formula, leaving prices and escaped dollars', () => {
		expect(withoutMath('hi @a $@b$ and $$@c$$, $5 and $10')).toBe('hi @a   and  , $5 and $10');
		expect(withoutMath('\\$@d$ costs')).toBe('\\$@d$ costs');
	});
});
