import { describe, expect, it } from 'vitest';
import { at, r } from '$lib/forum/conversations.testkit';
import { lastReplyAt, threadPeople } from './people';

describe('threadPeople', () => {
	it('is the starter alone on a thread without replies', () => {
		expect(threadPeople([], 'ann')).toEqual({ count: 1, recent: ['ann'] });
	});

	it('counts the starter once, newest poster first', () => {
		const index = [r('a', null, 1, 'bob'), r('b', null, 2, 'ann'), r('c', 'a', 3, 'cy')];
		expect(threadPeople(index, 'ann')).toEqual({ count: 3, recent: ['cy', 'ann', 'bob'] });
	});

	it('skips deleted replies', () => {
		const index = [
			r('a', null, 1, 'bob'),
			r('b', null, 2, 'dee', true),
			r('c', null, 3, 'bob', true)
		];
		expect(threadPeople(index, 'ann')).toEqual({ count: 2, recent: ['bob', 'ann'] });
	});

	it('holds at most six people in recent, and counts them all', () => {
		const names = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8'];
		const index = names.map((u, i) => r(`r${i}`, null, i + 1, u));
		const p = threadPeople(index, 'ann');
		expect(p.count).toBe(9);
		expect(p.recent).toEqual(['u8', 'u7', 'u6', 'u5', 'u4', 'u3']);
	});
});

describe('lastReplyAt', () => {
	it('is the newest reply that is not deleted', () => {
		const index = [r('a', null, 1), r('b', 'a', 4), r('c', null, 6, 'carol', true)];
		expect(lastReplyAt(index)).toEqual(at(4));
	});

	it('is null without replies', () => {
		expect(lastReplyAt([])).toBeNull();
		expect(lastReplyAt([r('a', null, 1, 'carol', true)])).toBeNull();
	});
});
