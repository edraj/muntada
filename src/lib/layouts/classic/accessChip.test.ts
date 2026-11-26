import { describe, expect, it } from 'vitest';
import { accessChip } from './accessChip';

describe('accessChip', () => {
	it('shows no chip when the person can start threads', () => {
		expect(accessChip({ canStart: true, canReply: true })).toBeNull();
		expect(accessChip({ canStart: true, canReply: false })).toBeNull();
	});
	it('shows Replies only when they can reply but not start', () => {
		expect(accessChip({ canStart: false, canReply: true })).toBe('replies_only');
	});
	it('shows Read only when they can do neither', () => {
		expect(accessChip({ canStart: false, canReply: false })).toBe('read_only');
	});
});
