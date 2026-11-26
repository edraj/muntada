import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ query: vi.fn() }));

import { countsFor, shouldForget } from './postCounts';

describe('countsFor', () => {
	it('names the person and their scopes', () => {
		expect(countsFor('dave', ['pub', 'mem'])).toBe('dave#pub|mem');
		expect(countsFor(null, ['pub'])).toBe('#pub');
	});

	it('tells a member from the visitor they become, and other scopes apart', () => {
		expect(countsFor('dave', ['pub', 'mem'])).not.toBe(countsFor(null, ['pub', 'mem']));
		expect(countsFor('dave', ['pub'])).not.toBe(countsFor('dave', ['pub', 'mem']));
		expect(countsFor('dave', ['pub'])).not.toBe(countsFor('carol', ['pub']));
	});
});

describe('shouldForget', () => {
	it('keeps the counts the first time, and while the person and scopes stay', () => {
		expect(shouldForget(null, 'dave#pub|mem')).toBe(false);
		expect(shouldForget('dave#pub|mem', 'dave#pub|mem')).toBe(false);
	});

	it('drops them for another person or other scopes', () => {
		// signing out: a member's counts must not show to the visitor they become
		expect(shouldForget('dave#pub|mem', '#pub')).toBe(true);
		expect(shouldForget('dave#pub|mem', 'carol#pub|mem')).toBe(true);
		expect(shouldForget('dave#pub', 'dave#pub|mem')).toBe(true);
	});
});
