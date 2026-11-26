import { describe, expect, it } from 'vitest';
import type { RowView } from '$lib/components/lists/rowView';
import { rowState } from './classicRow';

const v: RowView = {
	bold: false,
	replies: 0,
	newReplies: null,
	pinned: false,
	solved: false,
	closed: false,
	duplicate: false
};

describe('rowState', () => {
	it('shows closed over pinned over unread', () => {
		expect(rowState({ ...v, closed: true, pinned: true, bold: true })).toBe('closed');
		expect(rowState({ ...v, pinned: true, bold: true })).toBe('pinned');
		expect(rowState({ ...v, bold: true })).toBe('unread');
		expect(rowState(v)).toBe('read');
	});
});
