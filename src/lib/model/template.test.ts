import { describe, expect, it } from 'vitest';
import {
	TEMPLATE_MAX,
	bodyForCategory,
	draftBody,
	storedTemplate,
	templateOf,
	untouched
} from './template';

const BUG = '## Steps\n\n1. \n\n## Expected\n';
const IDEA = '## The idea\n\n';

describe('templateOf', () => {
	it("is the category's starting text, '' without one", () => {
		expect(templateOf({ template: BUG })).toBe(BUG);
		expect(templateOf({})).toBe('');
		expect(templateOf({ template: null })).toBe('');
		expect(templateOf(undefined)).toBe('');
		expect(templateOf(null)).toBe('');
	});
	it('reads a blank one as none, and makes every line end `\\n` (what the editor keeps)', () => {
		expect(templateOf({ template: '  \n\t ' })).toBe('');
		expect(templateOf({ template: 'a\r\nb\rc' })).toBe('a\nb\nc');
	});
	it('keeps trailing blank lines (the member starts typing below the headings)', () => {
		expect(templateOf({ template: IDEA })).toBe(IDEA);
	});
});

describe('bodyForCategory', () => {
	it('fills an empty body with the picked category’s starting text', () => {
		expect(bodyForCategory('', '', BUG)).toBe(BUG);
		expect(bodyForCategory('  \n', '', BUG)).toBe(BUG);
	});
	it('replaces the previous category’s untouched starting text', () => {
		expect(bodyForCategory(BUG, BUG, IDEA)).toBe(IDEA);
		// a category without one empties it
		expect(bodyForCategory(BUG, BUG, '')).toBe('');
	});
	it('never replaces the member’s own text', () => {
		expect(bodyForCategory('My own words', '', BUG)).toBe('My own words');
		expect(bodyForCategory(`${BUG}typed`, BUG, IDEA)).toBe(`${BUG}typed`);
		// a starting text the form did not fill in is the member's (a restored draft's) text
		expect(bodyForCategory(BUG, '', IDEA)).toBe(BUG);
	});
	it('leaves an empty body as it is when the category has no starting text', () => {
		expect(bodyForCategory('', '', '')).toBe('');
		expect(bodyForCategory(' ', '', '')).toBe(' ');
	});
});

describe('untouched and draftBody', () => {
	it('an untouched starting text is nothing a draft keeps', () => {
		expect(untouched(BUG, BUG)).toBe(true);
		expect(draftBody(BUG, BUG)).toBe('');
		expect(untouched(BUG.replace(/\n/g, '\r\n'), BUG)).toBe(true);
	});
	it('an edited one, or one the form did not fill in, is kept', () => {
		expect(untouched(`${BUG}x`, BUG)).toBe(false);
		expect(draftBody(`${BUG}x`, BUG)).toBe(`${BUG}x`);
		expect(untouched('', '')).toBe(false);
		expect(draftBody(BUG, '')).toBe(BUG);
	});
});

describe('storedTemplate', () => {
	it('stores none as null (an update then takes a stored one away)', () => {
		expect(storedTemplate('')).toBeNull();
		expect(storedTemplate('   ')).toBeNull();
		expect(storedTemplate(undefined)).toBeNull();
		expect(storedTemplate(null)).toBeNull();
		expect(storedTemplate('a\r\nb')).toBe('a\nb');
	});
	it('allows 4000 characters', () => {
		expect(TEMPLATE_MAX).toBe(4000);
	});
});
