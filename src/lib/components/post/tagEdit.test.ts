import { describe, expect, it } from 'vitest';
import { changedTags } from './tagEdit';

describe('changedTags', () => {
	it('sends nothing when the tags are the same ordered list (an old unsafe tag is never rewritten)', () => {
		expect(changedTags(['C++'], ['C++'])).toBeUndefined();
		expect(changedTags([], [])).toBeUndefined();
	});
	it('sends the new list when it differs', () => {
		expect(changedTags(['a'], ['a', 'b'])).toEqual(['a', 'b']);
		expect(changedTags(['a', 'b'], ['b', 'a'])).toEqual(['b', 'a']);
		expect(changedTags(['a'], [])).toEqual([]);
	});
});
