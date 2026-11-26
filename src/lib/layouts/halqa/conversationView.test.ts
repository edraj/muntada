import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import type { TableItem } from '$lib/components/lists/rowView';
import type { ReadRecord, Thread } from '$lib/model/types';
import { conversationView, type ConversationCtx } from './conversationView';
import { ownWords } from './ownWords';

const now = new Date('2026-12-03T12:00:00Z');
const joined = new Date('2026-01-01T00:00:00Z');

function item(
	o: {
		replies?: number;
		body?: Partial<Thread['body']>;
		owner?: string;
		read?: ReadRecord;
		created?: Date;
	} = {}
): TableItem {
	const created = o.created ?? new Date('2026-12-02T10:00:00Z');
	return {
		thread: {
			owner: o.owner ?? 'omar',
			createdAt: created,
			body: {
				title: 'Arabic text in PDFs',
				body: 'Every **Arabic** line comes out reversed.',
				accepted_reply: null,
				pinned: false,
				locked: false,
				deleted: false,
				...o.body
			}
		} as Thread,
		stats: { replies: o.replies ?? 0, lastActivity: new Date('2026-12-03T11:00:00Z') },
		read: o.read
	};
}

const ctx = (o: Partial<ConversationCtx> = {}): ConversationCtx => ({
	now,
	joinedAt: null,
	qa: false,
	last: undefined,
	today: undefined,
	ignores: () => false,
	...o
});

describe('the preview line', () => {
	it('shows the opening post, by its starter, while there are no replies', () => {
		expect(conversationView(item(), ctx()).preview).toEqual({
			kind: 'opening',
			who: 'omar',
			text: 'Every Arabic line comes out reversed.'
		});
	});

	it('shows the newest reply by its author once it is read, and nothing before', () => {
		const it2 = item({ replies: 3 });
		expect(conversationView(it2, ctx()).preview).toEqual({ kind: 'unknown' });
		expect(conversationView(it2, ctx({ last: null })).preview).toEqual({ kind: 'unknown' });
		expect(
			conversationView(it2, ctx({ last: { owner: 'noor', body: 'Saving this.', deleted: false } }))
				.preview
		).toEqual({ kind: 'reply', who: 'noor', text: 'Saving this.' });
	});

	it("never shows a deleted reply's words, nor an ignored member's", () => {
		const it2 = item({ replies: 2 });
		expect(
			conversationView(it2, ctx({ last: { owner: 'noor', body: '', deleted: true } })).preview
		).toEqual({ kind: 'deleted', who: 'noor', post: 'reply' });
		const ignores = (u: string) => u === 'noor';
		expect(
			conversationView(
				it2,
				ctx({ last: { owner: 'noor', body: 'secret', deleted: false }, ignores })
			).preview
		).toEqual({ kind: 'ignored' });
		expect(conversationView(item({ owner: 'noor' }), ctx({ ignores })).preview).toEqual({
			kind: 'ignored'
		});
	});

	it("never shows a deleted thread's own words (its body is kept)", () => {
		const gone = item({ body: { deleted: true, body: 'Words taken back.' } });
		expect(conversationView(gone, ctx()).preview).toEqual({
			kind: 'deleted',
			who: 'omar',
			post: 'opening'
		});
		// with replies, the newest reply stands for it as usual
		expect(
			conversationView(
				item({ replies: 1, body: { deleted: true } }),
				ctx({ last: { owner: 'noor', body: 'Still here.', deleted: false } })
			).preview
		).toEqual({ kind: 'reply', who: 'noor', text: 'Still here.' });
	});

	it("leaves out the lines a reply quotes, and a spoiler's text", () => {
		expect(ownWords('> Run a shaper first\n\nSaving this thread.')).toBe('Saving this thread.');
		expect(ownWords('> only a quote')).toBe('only a quote');
		expect(ownWords('The end is ||Rosebud||')).not.toContain('Rosebud');
	});
});

describe('the badge', () => {
	it('is a plain count, 0 included, for a thread with nothing new', () => {
		expect(conversationView(item(), ctx()).badge).toEqual({ kind: 'count', n: 0 });
		expect(conversationView(item({ replies: 7 }), ctx()).badge).toEqual({ kind: 'count', n: 7 });
	});

	it('says "N today" once today is counted', () => {
		expect(conversationView(item({ replies: 7 }), ctx({ today: 2 })).badge).toEqual({
			kind: 'today',
			n: 2
		});
		expect(conversationView(item({ replies: 7 }), ctx({ today: 0 })).badge).toEqual({
			kind: 'count',
			n: 7
		});
	});

	it('says "N new" to a member who read the thread before, over everything else', () => {
		const read: ReadRecord = {
			key: 'k',
			threadSubpath: '/c/pub/qa/t1',
			seen: 4,
			readAt: new Date('2026-12-02T12:00:00Z')
		};
		const v = conversationView(
			item({ replies: 11, read, body: { locked: true } }),
			ctx({ joinedAt: joined, today: 3 })
		);
		expect(v.badge).toEqual({ kind: 'new', n: 7 });
	});

	it('says Duplicate, not Closed, for a thread marked a duplicate', () => {
		const of = { category: 'general', shortname: 'orig1', title: 'Original' };
		expect(
			conversationView(
				item({ replies: 2, body: { locked: true, duplicate_of: of } }),
				ctx({ today: 2, duplicates: true })
			).badge
		).toEqual({ kind: 'duplicate' });
		// without the forum's marker: just closed
		expect(
			conversationView(
				item({ replies: 2, body: { locked: true, duplicate_of: of } }),
				ctx({ today: 2 })
			).badge
		).toEqual({ kind: 'closed' });
	});

	it('says Closed for a locked thread with nothing new', () => {
		expect(
			conversationView(item({ replies: 2, body: { locked: true } }), ctx({ today: 2 })).badge
		).toEqual({ kind: 'closed' });
	});

	it('says New for an unread thread without replies (members only)', () => {
		const fresh = item({ created: new Date('2026-12-03T11:30:00Z') });
		expect(conversationView(fresh, ctx({ joinedAt: joined })).badge).toEqual({ kind: 'fresh' });
		expect(conversationView(fresh, ctx()).badge).toEqual({ kind: 'count', n: 0 });
	});
});
