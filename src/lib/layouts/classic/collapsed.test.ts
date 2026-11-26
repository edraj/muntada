import { describe, expect, it } from 'vitest';
import { parseCollapsed } from './collapsed';

describe('parseCollapsed', () => {
	it('reads a list of keys, the empty key included', () => {
		expect([...parseCollapsed('["news",""]')]).toEqual(['news', '']);
	});
	it('treats missing, broken or foreign values as none', () => {
		expect(parseCollapsed(null).size).toBe(0);
		expect(parseCollapsed('{oops').size).toBe(0);
		expect(parseCollapsed('{"a":1}').size).toBe(0);
		expect([...parseCollapsed('["a",1,null]')]).toEqual(['a']);
	});
});
