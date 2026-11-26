import { describe, expect, it } from 'vitest';
import { cleanTag, isSafeTag, MAX_TAG_LENGTH, MAX_TAGS, tagPath } from './tags';

describe('isSafeTag', () => {
	it.each(['web-dev', 'a_b', 'برمجة', 'تعلم-الآلة', '2024'])('accepts %s', (t) => {
		expect(isSafeTag(t)).toBe(true);
	});
	it.each([
		'c++',
		'-x',
		'x-',
		'_x',
		'x_',
		'null',
		'true',
		'false',
		'NULL',
		'True',
		'',
		'a'.repeat(33),
		'a b',
		'a"b',
		'a|b'
	])('rejects %j', (t) => {
		expect(isSafeTag(t)).toBe(false);
	});
	it('accepts 32 characters', () => {
		expect(isSafeTag('a'.repeat(32))).toBe(true);
	});
});

describe('cleanTag', () => {
	it.each([
		[' Web Dev ', 'web-dev'],
		['C++', 'c'],
		['--x--', 'x'],
		['NULL', ''],
		['***', ''],
		['', ''],
		['a'.repeat(40), 'a'.repeat(32)],
		['x'.repeat(31) + '-yy', 'x'.repeat(31)],
		['  برمجة  ويب ', 'برمجة-ويب']
	])('%j -> %j', (raw, want) => {
		expect(cleanTag(raw)).toBe(want);
	});
	it('always gives a safe tag or nothing', () => {
		for (const raw of ['a b', 'FALSE', 'x"y|z', '-_-', 'True ', 'é_è', 'ab́c'])
			expect(cleanTag(raw) === '' || isSafeTag(cleanTag(raw))).toBe(true);
	});
});

describe('tagPath', () => {
	it('is null for a tag that is not safe', () => {
		expect(tagPath('c++')).toBeNull();
		expect(tagPath('')).toBeNull();
	});
	it('encodes the tag into the path', () => {
		expect(tagPath('web-dev')).toBe('/tag/web-dev');
		expect(tagPath('تعلم-الآلة')).toMatch(/^\/tag\/%D8%AA%D8%B9/);
	});
});

describe('limits', () => {
	it('are exported', () => {
		expect(MAX_TAG_LENGTH).toBe(32);
		expect(MAX_TAGS).toBe(5);
	});
});
