import { describe, it, expect, vi } from 'vitest';
import { layoutReplies } from '$lib/forum/conversations';
import type { IndexedReply } from '$lib/model/types';
import {
	CURRENT_LINE_PX,
	currentPost,
	fractionOf,
	keyStep,
	postAt,
	postIndex,
	postTops,
	readingPost,
	timelinePosts,
	type TimelinePost
} from './timeline';

const reply = (
	shortname: string,
	parent: string | null,
	createdAt: Date,
	deleted = false
): IndexedReply => ({ shortname, parent, owner: 'u', createdAt, deleted });

describe('timeline', () => {
	it('lists the opening post, then the main replies (deleted ones too), without side replies', () => {
		const r1 = new Date(2026, 10, 11);
		const r2 = new Date(2026, 10, 12);
		const r3 = new Date(2026, 10, 13);
		const layout = layoutReplies([
			reply('r1', null, r1),
			reply('s1', 'r1', new Date(2026, 10, 11, 5)),
			reply('r2', null, r2, true),
			reply('r3', null, r3)
		]);
		const thread = { shortname: 't', createdAt: new Date(2026, 10, 10) };
		expect(timelinePosts(thread, layout)).toEqual([
			{ name: 't', at: thread.createdAt },
			{ name: 'r1', at: r1 },
			{ name: 'r2', at: r2 },
			{ name: 'r3', at: r3 }
		]);
	});

	it('postAt maps a track fraction to a post, clamped and rounded', () => {
		expect(postAt(0, 46)).toBe(0);
		expect(postAt(1, 46)).toBe(45);
		expect(postAt(0.5, 3)).toBe(1);
		expect(postAt(-0.2, 10)).toBe(0);
		expect(postAt(1.4, 10)).toBe(9);
		expect(postAt(0.7, 1)).toBe(0);
		expect(postAt(0.49, 2)).toBe(0);
		expect(postAt(0.5, 2)).toBe(1);
	});

	it('fractionOf places a post on the track', () => {
		expect(fractionOf(0, 46)).toBe(0);
		expect(fractionOf(45, 46)).toBe(1);
		expect(fractionOf(1, 3)).toBe(0.5);
		expect(fractionOf(0, 1)).toBe(0);
	});

	it('currentPost is the last post on the page whose top has passed the line', () => {
		expect(currentPost([120, 400, 800], 225, false)).toBe(0);
		expect(currentPost([-300, 100, 500], 225, false)).toBe(1);
		expect(currentPost([-600, null, null, 150, 500], 225, false)).toBe(3);
		expect(currentPost([-900, -500, null, null], 225, false)).toBe(1);
	});

	it('currentPost is the last post on the page once the page is at its end', () => {
		expect(currentPost([-900, 300, 700, null], 225, true)).toBe(2);
	});

	it('keyStep moves by post, by page, and to either end; arrows follow the reading direction', () => {
		expect(keyStep('ArrowDown', 'ltr', 0, 46)).toBe(1);
		expect(keyStep('ArrowUp', 'ltr', 0, 46)).toBe(0);
		expect(keyStep('ArrowRight', 'ltr', 5, 46)).toBe(6);
		expect(keyStep('ArrowLeft', 'ltr', 5, 46)).toBe(4);
		expect(keyStep('ArrowLeft', 'rtl', 5, 46)).toBe(6);
		expect(keyStep('ArrowRight', 'rtl', 5, 46)).toBe(4);
		expect(keyStep('PageDown', 'ltr', 0, 46)).toBe(5);
		expect(keyStep('PageUp', 'ltr', 3, 46)).toBe(0);
		expect(keyStep('PageDown', 'ltr', 0, 3)).toBe(1);
		expect(keyStep('PageDown', 'ltr', 0, 41)).toBe(4);
		expect(keyStep('Home', 'ltr', 20, 46)).toBe(0);
		expect(keyStep('End', 'ltr', 0, 46)).toBe(45);
		expect(keyStep('Enter', 'ltr', 0, 46)).toBeNull();
		expect(keyStep('j', 'ltr', 0, 46)).toBeNull();
	});

	describe('measuring the reading: only the posts on the page, and nothing while hidden', () => {
		const at = new Date(2026, 10, 10);
		const posts: TimelinePost[] = ['t', 'r1', 'r2', 'r3', 'r4'].map((name) => ({ name, at }));
		/** A post as PostItem mounts it, at `top` px from the top of the window. */
		const post = (key: string, top: number) => {
			const el = document.createElement('article');
			el.dataset.post = key;
			el.getBoundingClientRect = vi.fn(() => ({ top }) as DOMRect);
			return el;
		};
		/** The page's posts: the opening post, the accepted answer's copy, main and side replies. */
		const page = () => {
			const root = document.createElement('div');
			root.append(
				post('t', -400),
				post(':accepted', -200),
				post('r1', -100),
				post('s1', 20), // a side reply in an open conversation
				post('r3', 300),
				post('r1', 900) // a second r1 (none on the page; the first one counts, as by id)
			);
			return root;
		};
		const shown = (rects: number) => {
			const el = document.createElement('div');
			el.getClientRects = () => ({ length: rects }) as DOMRectList;
			return el;
		};

		it('postIndex places each post on the timeline by name', () => {
			expect([...postIndex(posts)]).toEqual([
				['t', 0],
				['r1', 1],
				['r2', 2],
				['r3', 3],
				['r4', 4]
			]);
		});

		it("postTops reads the timeline's posts mounted on the page in one pass, null for the others", () => {
			const root = page();
			const all = vi.spyOn(root, 'querySelectorAll');
			expect(postTops(root, postIndex(posts), posts.length)).toEqual([-400, -100, null, 300, null]);
			expect(all).toHaveBeenCalledOnce();
		});

		it('a long thread costs what is on the page: 2,000 posts, 3 mounted, 3 measured', () => {
			const many: TimelinePost[] = Array.from({ length: 2000 }, (_, i) => ({ name: `r${i}`, at }));
			const root = document.createElement('div');
			const els = [post('r0', -50), post('r1', 100), post('r2', 600)];
			root.append(...els);
			const tops = postTops(root, postIndex(many), many.length);
			expect(tops.filter((x) => x !== null)).toEqual([-50, 100, 600]);
			expect(tops).toHaveLength(2000);
			for (const el of els) expect(el.getBoundingClientRect).toHaveBeenCalledOnce();
		});

		it('readingPost follows the reading from the posts on the page', () => {
			const index = postIndex(posts);
			expect(readingPost(shown(1), page(), index, posts.length, () => false)).toBe(
				currentPost([-400, -100, null, 300, null], CURRENT_LINE_PX, false)
			);
			expect(readingPost(shown(1), page(), index, posts.length, () => true)).toBe(3);
		});

		it('readingPost while the timeline is hidden (display: none, no box): null, nothing read', () => {
			const root = page();
			const all = vi.spyOn(root, 'querySelectorAll');
			const atEnd = vi.fn(() => false);
			expect(readingPost(shown(0), root, postIndex(posts), posts.length, atEnd)).toBeNull();
			expect(readingPost(null, root, postIndex(posts), posts.length, atEnd)).toBeNull();
			expect(all).not.toHaveBeenCalled();
			expect(atEnd).not.toHaveBeenCalled();
		});
	});
});
