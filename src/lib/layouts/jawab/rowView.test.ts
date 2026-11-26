import { describe, expect, it } from 'vitest';
import type { TableItem } from '$lib/components/lists/rowView';
import type { Thread } from '$lib/model/types';
import { jawabRow } from './rowView';

const now = new Date('2026-11-17T12:00:00Z');
const early = new Date('2026-11-16T12:00:00Z');
const ctx = (qa: boolean, answers: number | null = null) => ({
	now,
	joinedAt: null,
	qa,
	answers
});
const item = (
	replies: number,
	body: Partial<Thread['body']> = {},
	posters?: string[]
): TableItem => ({
	thread: {
		owner: 'asker',
		createdAt: early,
		body: { title: 't', body: 'x', accepted_reply: null, ...body }
	} as Thread,
	stats: { replies, lastActivity: replies ? now : early, ...(posters ? { posters } : {}) }
});

describe('jawabRow excerpt', () => {
	it('turns markdown links, code and HTML into plain text, at most 220 long', () => {
		const md =
			'See [the docs](https://x.test) and `code` <b>bold</b> <script>alert(1)</script> ' +
			'w '.repeat(200);
		const ex = jawabRow(item(0, { body: md }), ctx(true, 0)).excerpt;
		expect(ex).toContain('See the docs and code bold');
		expect(ex).not.toMatch(/[<>`[\]]|https:|alert/);
		expect(ex.length).toBeLessThanOrEqual(220);
	});
});

describe('jawabRow box', () => {
	it('is accepted for a solved question', () => {
		expect(jawabRow(item(3, { accepted_reply: 'r1' }), ctx(true, 2)).box).toBe('accepted');
	});
	it('is answered for a question with answers and none accepted', () => {
		expect(jawabRow(item(3), ctx(true, 2)).box).toBe('answered');
	});
	it('is none for a question without answers', () => {
		expect(jawabRow(item(0), ctx(true, 0)).box).toBe('none');
	});
	it('is pending while a questions answers are unknown, whatever its replies', () => {
		expect(jawabRow(item(0), ctx(true)).box).toBe('pending');
		expect(jawabRow(item(5), ctx(true)).box).toBe('pending');
	});
	it('stays accepted while answers are unknown, without a number', () => {
		const r = jawabRow(item(3, { accepted_reply: 'r1' }), ctx(true));
		expect(r.box).toBe('accepted');
		expect(r.count).toBeNull();
	});
	it('is plain for a non-Q&A thread with replies, never accepted or answered', () => {
		expect(jawabRow(item(4, { accepted_reply: 'r1' }), ctx(false)).box).toBe('plain');
		expect(jawabRow(item(0), ctx(false)).box).toBe('none');
	});
});

describe('jawabRow count', () => {
	it('prefers answers', () => {
		expect(jawabRow(item(5), ctx(true, 2)).count).toBe(2);
		expect(jawabRow(item(5), ctx(true, 0)).count).toBe(0);
	});
	it('is unknown for a question until its answers arrive', () => {
		expect(jawabRow(item(5), ctx(true)).count).toBeNull();
	});
	it('is the replies for a thread that is not a question', () => {
		expect(jawabRow(item(5), ctx(false)).count).toBe(5);
	});
	it('keeps the base row view', () => {
		const r = jawabRow(item(5, { pinned: true }), ctx(true, 2));
		expect(r.replies).toBe(5);
		expect(r.pinned).toBe(true);
	});
});

describe('jawabRow last', () => {
	const withPoster = (qa: boolean, answers: number | null, poster: string | null) => ({
		...ctx(qa, answers),
		poster
	});

	it('is the asker asking a question with no replies', () => {
		expect(jawabRow(item(0), ctx(true)).last).toEqual({ user: 'asker', verb: 'asked', at: early });
	});
	it('is the starter posting a non-Q&A thread with no replies', () => {
		expect(jawabRow(item(0), ctx(false)).last).toEqual({
			user: 'asker',
			verb: 'posted',
			at: early
		});
	});
	it("is the newest reply's author answering, when every reply is an answer", () => {
		expect(jawabRow(item(2), withPoster(true, 2, 'bob')).last).toEqual({
			user: 'bob',
			verb: 'answered',
			at: now
		});
	});
	it('never says "answered" beside 0 answers: a question with comments only replied', () => {
		const r = jawabRow(item(2), withPoster(true, 0, 'cy'));
		expect(r.box).toBe('none');
		expect(r.last).toEqual({ user: 'cy', verb: 'replied', at: now });
	});
	it('says "replied" while the answers are unknown, or when some replies are not answers', () => {
		const pending = jawabRow(item(2), withPoster(true, null, 'bob'));
		expect(pending.box).toBe('pending');
		expect(pending.last.verb).toBe('replied');
		// a comment (or a deleted reply) may be the newest
		expect(jawabRow(item(3), withPoster(true, 2, 'bob')).last.verb).toBe('replied');
		// an accepted answer, the answers still unknown
		expect(
			jawabRow(item(3, { accepted_reply: 'r1' }), withPoster(true, null, 'bob')).last.verb
		).toBe('replied');
	});
	it("is the newest reply's author replying to a non-Q&A thread", () => {
		expect(jawabRow(item(2), withPoster(false, null, 'bob')).last).toEqual({
			user: 'bob',
			verb: 'replied',
			at: now
		});
	});
	it("names the one poster dmart lists, else nobody until the newest reply's author is known", () => {
		// one person wrote every reply: theirs is the newest
		expect(jawabRow(item(3, {}, ['bob', 'bob']), ctx(true, 3)).last.user).toBe('bob');
		// `posters` is in no set order: with several names the first is not the newest reply's
		expect(jawabRow(item(2, {}, ['bob', 'cy']), ctx(true, 2)).last).toEqual({
			user: null,
			verb: 'answered',
			at: now
		});
		expect(jawabRow(item(2), withPoster(false, null, null)).last.user).toBeNull();
		// the newest reply's author, once known, wins
		expect(jawabRow(item(2, {}, ['bob', 'cy']), withPoster(true, 2, 'cy')).last.user).toBe('cy');
	});
});
