import { describe, expect, it } from 'vitest';
import type { InboxItem } from './notifications';
import { groupInbox } from './inboxRows';

let n = 0;
const item = (
	kind: InboxItem['kind'],
	thread: string,
	read = false,
	reply: string | null = null
): InboxItem => ({
	shortname: `n${++n}`,
	kind,
	actor: 'bob',
	target: reply
		? { subpath: `/c/pub/general/${thread}`, shortname: reply }
		: { subpath: '/c/pub/general', shortname: thread },
	excerpt: '',
	read,
	createdAt: new Date(2026, 0, 1),
	action: null
});

describe('groupInbox', () => {
	it('collapses unread follow_reply items of one thread into one row', () => {
		const a1 = item('follow_reply', 'a', false, 'r1');
		const mention = item('mention', 'b');
		const a2 = item('follow_reply', 'a', false, 'r2');
		const a3 = item('follow_reply', 'a');
		const rows = groupInbox([a1, mention, a2, a3]);
		expect(rows).toHaveLength(2);
		expect(rows[0].kind).toBe('follow_reply');
		expect(rows[0].count).toBe(3);
		expect(rows[0].items).toEqual([a1, a2, a3]);
		expect(rows[1].items).toEqual([mention]);
		expect(rows[1].count).toBe(1);
	});

	it('does not merge a read follow_reply with unread ones', () => {
		const rows = groupInbox([
			item('follow_reply', 'a'),
			item('follow_reply', 'a', true),
			item('follow_reply', 'a')
		]);
		expect(rows.map((r) => r.count)).toEqual([2, 1]);
	});

	it('keeps different threads and other kinds apart', () => {
		const rows = groupInbox([
			item('follow_reply', 'a'),
			item('follow_reply', 'b'),
			item('reply', 'a'),
			item('reply', 'a')
		]);
		expect(rows.map((r) => r.count)).toEqual([1, 1, 1, 1]);
	});

	it('returns an empty list for an empty inbox', () => {
		expect(groupInbox([])).toEqual([]);
	});
});
