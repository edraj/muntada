import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	DRAFT_MAX_AGE_MS,
	DRAFT_SAVE_MS,
	draftBox,
	draftKey,
	draftTimer,
	dropDraft,
	dropMemberDrafts,
	flushDrafts,
	loadDraft,
	loadEditDraft,
	loadReplyDraft,
	loadThreadDraft,
	memberDrafts,
	sameEdit,
	saveDraft,
	sweepDrafts,
	threadDraftEmpty,
	withoutPending,
	type ThreadDraft
} from './drafts';

const NOW = Date.UTC(2026, 10, 30, 12);
const DAY = 24 * 60 * 60_000;
const thread = { uuid: 'AB12CD34-0000-4000-8000-00000000000A' };

const stored = (member: string, box: string) => localStorage.getItem(draftKey(member, box));

beforeEach(() => localStorage.clear());
afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('keys', () => {
	it('are per member and per box, the post keys lowercase without dashes', () => {
		expect(draftBox.reply(thread)).toBe('reply:ab12cd3400004000800000000000000a');
		expect(draftBox.side(thread, 'r_7')).toBe('side:ab12cd3400004000800000000000000a:r_7');
		expect(draftBox.thread('أسئلة')).toBe('thread:أسئلة');
		expect(draftBox.thread('')).toBe('thread:');
		expect(draftBox.edit(thread)).toBe('edit:ab12cd3400004000800000000000000a');
		expect(draftKey('alice', 'reply:x')).toBe('montada:draft:alice:reply:x');
	});

	it('a post without a uuid has no box (every such post would share it)', () => {
		expect(draftBox.reply({ uuid: '' })).toBeNull();
		expect(draftBox.side({ uuid: '' }, 'r_7')).toBeNull();
		expect(draftBox.side(thread, '')).toBeNull();
		expect(draftBox.edit({ uuid: '' })).toBeNull();
	});

	it('keep one member’s draft from another’s, and one box’s from another’s', () => {
		saveDraft('alice', 'reply:x', { body: 'A' }, NOW);
		saveDraft('bob', 'reply:x', { body: 'B' }, NOW);
		saveDraft('alice', 'reply:y', { body: 'C' }, NOW);
		expect(loadDraft('alice', 'reply:x', NOW)).toEqual({ body: 'A' });
		expect(loadDraft('bob', 'reply:x', NOW)).toEqual({ body: 'B' });
		expect(loadDraft('alice', 'reply:y', NOW)).toEqual({ body: 'C' });
		expect(loadDraft('bob', 'reply:y', NOW)).toBeNull();
	});

	it('a saved draft records when it was saved', () => {
		saveDraft('alice', 'reply:x', { body: 'A' }, NOW);
		expect(JSON.parse(stored('alice', 'reply:x')!)).toEqual({ at: NOW, data: { body: 'A' } });
	});

	it('saving nothing (null) drops the draft', () => {
		saveDraft('alice', 'reply:x', { body: 'A' }, NOW);
		expect(saveDraft('alice', 'reply:x', null, NOW)).toBe(true);
		expect(stored('alice', 'reply:x')).toBeNull();
	});

	it('dropDraft drops that box only', () => {
		saveDraft('alice', 'reply:x', { body: 'A' }, NOW);
		saveDraft('alice', 'reply:y', { body: 'B' }, NOW);
		dropDraft('alice', 'reply:x');
		expect(stored('alice', 'reply:x')).toBeNull();
		expect(stored('alice', 'reply:y')).not.toBeNull();
	});
});

describe('expiry', () => {
	it('keeps a draft for 30 days, then drops it on read', () => {
		saveDraft('alice', 'reply:x', { body: 'A' }, NOW);
		expect(loadDraft('alice', 'reply:x', NOW + DRAFT_MAX_AGE_MS)).toEqual({ body: 'A' });
		expect(loadDraft('alice', 'reply:x', NOW + 30 * DAY + 1)).toBeNull();
		expect(stored('alice', 'reply:x')).toBeNull();
	});

	it('drops an unreadable entry on read', () => {
		localStorage.setItem(draftKey('alice', 'reply:x'), '{not json');
		localStorage.setItem(draftKey('alice', 'reply:y'), JSON.stringify({ at: 'x', data: {} }));
		expect(loadDraft('alice', 'reply:x', NOW)).toBeNull();
		expect(loadDraft('alice', 'reply:y', NOW)).toBeNull();
		expect(stored('alice', 'reply:x')).toBeNull();
		expect(stored('alice', 'reply:y')).toBeNull();
	});

	it('sweepDrafts drops every member’s expired drafts and leaves the rest of the storage', () => {
		saveDraft('alice', 'reply:old', { body: 'A' }, NOW - 31 * DAY);
		saveDraft('bob', 'edit:old', { body: 'B' }, NOW - 40 * DAY);
		saveDraft('bob', 'reply:new', { body: 'C' }, NOW - DAY);
		localStorage.setItem('montada.token', 'secret');
		sweepDrafts(NOW);
		expect(stored('alice', 'reply:old')).toBeNull();
		expect(stored('bob', 'edit:old')).toBeNull();
		expect(stored('bob', 'reply:new')).not.toBeNull();
		expect(localStorage.getItem('montada.token')).toBe('secret');
	});
});

describe('sign-out wipe', () => {
	it('memberDrafts lists that member’s live drafts, oldest first, not another’s', () => {
		saveDraft('ali', 'reply:x', { body: 'A' }, NOW - 2 * DAY);
		saveDraft('ali', 'edit:y', { body: 'B' }, NOW - DAY);
		saveDraft('ali', 'thread:', { title: 'old' }, NOW - DRAFT_MAX_AGE_MS - DAY);
		saveDraft('alice', 'reply:x', { body: 'C' }, NOW);
		localStorage.setItem(draftKey('ali', 'side:z:r'), '{not json');
		expect(memberDrafts('ali', NOW)).toEqual([
			{ box: 'reply:x', at: NOW - 2 * DAY, data: { body: 'A' } },
			{ box: 'edit:y', at: NOW - DAY, data: { body: 'B' } }
		]);
		expect(memberDrafts('bob', NOW)).toEqual([]);
	});

	it('dropMemberDrafts drops all of that member’s drafts, not another’s (even a longer name)', () => {
		saveDraft('ali', 'reply:x', { body: 'A' }, NOW);
		saveDraft('ali', 'edit:y', { body: 'B' }, NOW);
		saveDraft('alice', 'reply:x', { body: 'C' }, NOW);
		localStorage.setItem('montada.locale', 'ar');
		dropMemberDrafts('ali');
		expect(stored('ali', 'reply:x')).toBeNull();
		expect(stored('ali', 'edit:y')).toBeNull();
		expect(stored('alice', 'reply:x')).not.toBeNull();
		expect(localStorage.getItem('montada.locale')).toBe('ar');
	});
});

describe('queued images', () => {
	it('withoutPending leaves each queued image’s name and keeps uploaded images', () => {
		const md = 'Look:\n![lamp](pending:1)\n![desk photo](pending:2) and ![old](/media/x.png)';
		expect(withoutPending(md)).toBe('Look:\nlamp\ndesk photo and ![old](/media/x.png)');
	});

	it('every restored text is without them', () => {
		saveDraft('alice', 'r', { body: 'a ![p](pending:1)', quoteOf: 'q1' }, NOW);
		expect(loadReplyDraft('alice', 'r', NOW)).toEqual({ body: 'a p', quoteOf: 'q1' });
		saveDraft('alice', 'e', { title: 'T', body: '![p](pending:3)', fields: null }, NOW);
		expect(loadEditDraft('alice', 'e', NOW)).toEqual({ title: 'T', body: 'p', fields: null });
		saveDraft('alice', 't', { title: 'T', body: 'x ![p](pending:2)' }, NOW);
		expect(loadThreadDraft('alice', 't', NOW)?.body).toBe('x p');
	});
});

describe('storage that throws', () => {
	const boom = () => {
		throw new DOMException('blocked', 'SecurityError');
	};

	it('when localStorage itself can’t be read, there are no drafts and nothing throws', () => {
		vi.spyOn(window, 'localStorage', 'get').mockImplementation(boom);
		expect(saveDraft('alice', 'r', { body: 'A' }, NOW)).toBe(false);
		expect(loadDraft('alice', 'r', NOW)).toBeNull();
		expect(() => dropDraft('alice', 'r')).not.toThrow();
		expect(() => dropMemberDrafts('alice')).not.toThrow();
		expect(() => sweepDrafts(NOW)).not.toThrow();
	});

	it('when each call throws (a full storage, private mode), the same', () => {
		saveDraft('alice', 'r', { body: 'A' }, NOW);
		for (const m of ['getItem', 'setItem', 'removeItem', 'key'] as const)
			vi.spyOn(Storage.prototype, m).mockImplementation(boom);
		expect(saveDraft('alice', 'r', { body: 'B' }, NOW)).toBe(false);
		expect(saveDraft('alice', 'r', null, NOW)).toBe(false);
		expect(loadDraft('alice', 'r', NOW)).toBeNull();
		expect(loadReplyDraft('alice', 'r', NOW)).toBeNull();
		expect(() => dropDraft('alice', 'r')).not.toThrow();
		expect(() => dropMemberDrafts('alice')).not.toThrow();
		expect(() => sweepDrafts(NOW)).not.toThrow();
	});
});

describe('what each box keeps', () => {
	const threadDraft = (o: Partial<ThreadDraft> = {}): ThreadDraft => ({
		category: 'general',
		type: 'discussion',
		title: '',
		body: '',
		tags: [],
		fields: {},
		poll: null,
		event: null,
		...o
	});

	it('a thread draft keeps its event, and drops one without a start', () => {
		const event = {
			start: Date.UTC(2026, 11, 24, 18),
			end: null,
			tz: 'Asia/Baghdad',
			location: 'Hall',
			link: null
		};
		saveDraft('alice', 'ev', threadDraft({ title: 'T', event }), NOW);
		expect(loadThreadDraft('alice', 'ev', NOW)?.event).toEqual(event);
		saveDraft('alice', 'ev', { ...threadDraft({ title: 'T' }), event: { start: 'x' } }, NOW);
		expect(loadThreadDraft('alice', 'ev', NOW)?.event).toBeNull();
	});

	it('a reply draft needs text; quoteOf is optional', () => {
		saveDraft('alice', 'r', { body: '  ' }, NOW);
		expect(loadReplyDraft('alice', 'r', NOW)).toBeNull();
		saveDraft('alice', 'r', { body: 'Hi', quoteOf: 7 }, NOW);
		expect(loadReplyDraft('alice', 'r', NOW)).toEqual({ body: 'Hi', quoteOf: null });
	});

	it('a thread draft keeps its fields, drops values of the wrong kind and needs content', () => {
		const poll = {
			question: 'Pick?',
			options: [
				{ key: 'o1', label: 'A' },
				{ key: 'o2', label: 'B' }
			],
			multiple: true,
			closes_at: null
		};
		saveDraft(
			'alice',
			't',
			{
				...threadDraft({ title: 'T', tags: ['a', 'b'], poll }),
				tags: ['a', 3, 'b'],
				fields: { price: 3, color: 'red', ok: true, junk: { x: 1 } }
			},
			NOW
		);
		expect(loadThreadDraft('alice', 't', NOW)).toEqual(
			threadDraft({
				title: 'T',
				tags: ['a', 'b'],
				fields: { price: 3, color: 'red', ok: true },
				poll
			})
		);
		saveDraft('alice', 't', threadDraft({ category: 'x' }), NOW);
		expect(loadThreadDraft('alice', 't', NOW)).toBeNull();
	});

	it('threadDraftEmpty: blank fields and an untouched poll are empty; any typed content is not', () => {
		const untouched = {
			question: ' ',
			options: [
				{ key: 'o1', label: '' },
				{ key: 'o2', label: '' }
			],
			multiple: false,
			closes_at: null
		};
		expect(threadDraftEmpty(threadDraft({ fields: { a: '', b: false, c: null } }))).toBe(true);
		expect(threadDraftEmpty(threadDraft({ poll: untouched }))).toBe(true);
		expect(threadDraftEmpty(threadDraft({ title: 'x' }))).toBe(false);
		expect(threadDraftEmpty(threadDraft({ body: 'x' }))).toBe(false);
		expect(threadDraftEmpty(threadDraft({ tags: ['x'] }))).toBe(false);
		expect(threadDraftEmpty(threadDraft({ fields: { a: 0 } }))).toBe(false);
		expect(
			threadDraftEmpty(
				threadDraft({ poll: { ...untouched, options: [{ key: 'o1', label: 'A' }] } })
			)
		).toBe(false);
	});

	it('sameEdit: an edit draft that changes nothing of the post is not worth keeping', () => {
		const post = { title: 'T', body: 'B', fields: { a: 'x', b: '' } };
		expect(sameEdit({ title: 'T', body: 'B', fields: { a: 'x' } }, post)).toBe(true);
		expect(sameEdit({ title: 'T', body: 'B', fields: { a: 'x', c: false } }, post)).toBe(true);
		expect(sameEdit({ title: 'T2', body: 'B', fields: { a: 'x' } }, post)).toBe(false);
		expect(sameEdit({ title: 'T', body: 'B!', fields: { a: 'x' } }, post)).toBe(false);
		expect(sameEdit({ title: 'T', body: 'B', fields: { a: 'y' } }, post)).toBe(false);
		const reply = { title: null, body: 'B', fields: null };
		expect(sameEdit({ title: null, body: 'B', fields: null }, reply)).toBe(true);
		expect(sameEdit({ title: null, body: 'C', fields: null }, reply)).toBe(false);
	});
});

describe('draftTimer', () => {
	it('saves once typing pauses', () => {
		vi.useFakeTimers();
		const save = vi.fn();
		const t = draftTimer(save);
		t.schedule();
		vi.advanceTimersByTime(DRAFT_SAVE_MS - 1);
		t.schedule();
		vi.advanceTimersByTime(DRAFT_SAVE_MS - 1);
		expect(save).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(save).toHaveBeenCalledTimes(1);
	});

	it('flush saves a pending draft now, once; with none pending it does nothing', () => {
		vi.useFakeTimers();
		const save = vi.fn();
		const t = draftTimer(save);
		t.flush();
		expect(save).not.toHaveBeenCalled();
		t.schedule();
		t.flush();
		expect(save).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(DRAFT_SAVE_MS);
		expect(save).toHaveBeenCalledTimes(1);
	});

	it('cancel forgets a pending save (sent or discarded meanwhile)', () => {
		vi.useFakeTimers();
		const save = vi.fn();
		const t = draftTimer(save);
		t.schedule();
		t.cancel();
		vi.advanceTimersByTime(DRAFT_SAVE_MS);
		t.flush();
		expect(save).not.toHaveBeenCalled();
	});

	it('hiding or leaving the page saves every pending draft', () => {
		vi.useFakeTimers();
		const [a, b, c] = [vi.fn(), vi.fn(), vi.fn()];
		const [ta, tb] = [draftTimer(a), draftTimer(b)];
		draftTimer(c);
		ta.schedule();
		tb.schedule();
		window.dispatchEvent(new Event('pagehide'));
		expect(a).toHaveBeenCalledTimes(1);
		expect(b).toHaveBeenCalledTimes(1);
		expect(c).not.toHaveBeenCalled();
		ta.schedule();
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		expect(a).toHaveBeenCalledTimes(2);
		flushDrafts();
		expect(b).toHaveBeenCalledTimes(1);
	});
});

describe('edit drafts with tags', () => {
	it('keeps the tags of an opening post, and loads an old draft without them', () => {
		saveDraft('alice', 'e', { title: 'T', body: 'b', fields: {}, tags: ['a', 'b'] }, NOW);
		expect(loadEditDraft('alice', 'e', NOW)?.tags).toEqual(['a', 'b']);
		saveDraft('alice', 'e2', { title: 'T', body: 'b', fields: {} }, NOW);
		expect(loadEditDraft('alice', 'e2', NOW)?.tags).toBeUndefined();
	});
	it('differs from the post when the tags differ', () => {
		const post = { title: 'T', body: 'b', fields: {}, tags: ['C++'] };
		expect(sameEdit({ ...post }, post)).toBe(true);
		expect(sameEdit({ ...post, tags: ['C++', 'x'] }, post)).toBe(false);
		expect(sameEdit({ title: 'T', body: 'b', fields: {} }, post)).toBe(true);
	});
});
