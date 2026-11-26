import { describe, expect, it } from 'vitest';
import type { ReadRecord, Thread } from '$lib/model/types';
import { rowView, type TableItem } from './rowView';

const now = new Date('2026-11-17T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

function thread(over: Partial<Thread> = {}, body: Partial<Thread['body']> = {}): Thread {
	return {
		createdAt: daysAgo(2),
		body: { pinned: false, locked: false, accepted_reply: null, ...body },
		...over
	} as Thread;
}
const read = (seen: number): ReadRecord => ({
	key: 'k',
	threadSubpath: '/c/pub/general',
	seen,
	readAt: daysAgo(1)
});
const item = (t: Thread, replies: number, r?: ReadRecord): TableItem => ({
	thread: t,
	stats: { replies, lastActivity: now },
	read: r
});
const member = { now, joinedAt: daysAgo(10), qa: false };

describe('rowView', () => {
	it('a never-opened recent thread is bold with no new count', () => {
		const v = rowView(item(thread(), 2), member);
		expect(v.bold).toBe(true);
		expect(v.newReplies).toBeNull();
	});

	it('a thread with replies past the record is bold and counts them', () => {
		const v = rowView(item(thread({ createdAt: daysAgo(20) }), 12, read(9)), member);
		expect(v.bold).toBe(true);
		expect(v.newReplies).toBe(3);
		expect(v.replies).toBe(12);
	});

	it('a fully read thread is not bold', () => {
		const v = rowView(item(thread(), 5, read(5)), member);
		expect(v.bold).toBe(false);
		expect(v.newReplies).toBeNull();
	});

	it('a visitor never sees bold', () => {
		expect(rowView(item(thread(), 2), { ...member, joinedAt: null }).bold).toBe(false);
	});

	it('solved needs a QA thread with an accepted reply', () => {
		const t = thread({}, { accepted_reply: 'r1' });
		expect(rowView(item(t, 3), { ...member, qa: true }).solved).toBe(true);
		expect(rowView(item(t, 3), member).solved).toBe(false);
	});

	it('carries pinned and closed from the thread', () => {
		const v = rowView(item(thread({}, { pinned: true, locked: true }), 1), member);
		expect(v.pinned).toBe(true);
		expect(v.closed).toBe(true);
		expect(v.duplicate).toBe(false);
	});

	it('says a thread marked a duplicate is one, once the forum has duplicate questions', () => {
		const of = { category: 'general', shortname: 'orig1', title: 'Original' };
		const marked = item(thread({}, { locked: true, duplicate_of: of }), 1);
		const v = rowView(marked, { ...member, duplicates: true });
		expect(v.duplicate).toBe(true);
		expect(v.closed).toBe(true);
		// before "Update forum" brought them (no marker), a mark shows nowhere: a member may have
		// written it
		expect(rowView(marked, member).duplicate).toBe(false);
		expect(rowView(marked, { ...member, duplicates: false }).duplicate).toBe(false);
	});
});
