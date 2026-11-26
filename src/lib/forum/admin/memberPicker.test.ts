import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMember, latestSearch, memberNote, nextToAdd, removeMember } from './memberPicker';

const names = (n: number) => Array.from({ length: n }, (_, i) => `u${String(i).padStart(2, '0')}`);

describe('memberNote', () => {
	const note = (over: Partial<Parameters<typeof memberNote>[0]> = {}) =>
		memberNote({ known: true, read: true, role: 'moderator', block: null, ...over });

	it('says nothing for an account the group can give its role to', () => {
		expect(note()).toBeNull();
	});

	it("in a Moderator group, says why a member's role won't change", () => {
		expect(note({ block: 'self' })).toBe('membertags.role_not_changed_self');
		expect(note({ block: 'foreign' })).toBe('membertags.role_not_changed_foreign');
	});

	it('says nothing about roles in a group without one', () => {
		expect(note({ role: null, block: 'self' })).toBeNull();
		expect(note({ role: null, block: 'foreign' })).toBeNull();
	});

	it('marks a member who is no longer a forum account, once the accounts were read', () => {
		expect(note({ known: false })).toBe('membertags.group_member_unknown');
		expect(note({ known: false, role: null })).toBe('membertags.group_member_unknown');
		expect(note({ known: false, read: false })).toBeNull(); // not read yet, or the read failed
	});
});

describe('addMember', () => {
	it('adds at the end and gives the page the new member is on', () => {
		expect(addMember(['a', 'b'], 'c')).toEqual({ members: ['a', 'b', 'c'], page: 1 });
		expect(addMember(names(20), 'new')).toEqual({ members: [...names(20), 'new'], page: 2 });
		expect(addMember([], 'a')).toEqual({ members: ['a'], page: 1 });
	});

	it('refuses someone already in the group (no change at all)', () => {
		expect(addMember(['a', 'b'], 'a')).toBeNull();
	});

	it('leaves the list it was given alone', () => {
		const before = ['a'];
		addMember(before, 'b');
		expect(before).toEqual(['a']);
	});
});

describe('removeMember', () => {
	it('focuses the Remove button that takes the removed one’s place', () => {
		// u03 on page 1: u04 moves into its place, at the same position
		expect(removeMember(names(5), 'u03', 1)).toEqual({
			members: ['u00', 'u01', 'u02', 'u04'],
			page: 1,
			focus: 3
		});
	});

	it('focuses the one before when the last of the list goes', () => {
		expect(removeMember(names(5), 'u04', 1)).toMatchObject({ page: 1, focus: 3 });
	});

	it('pulls the next page’s first member onto this page', () => {
		// 25 members, page 1: u19 (last on page 1) goes, u20 takes its place
		const r = removeMember(names(25), 'u19', 1);
		expect(r?.members).toHaveLength(24);
		expect(r).toMatchObject({ page: 1, focus: 19 });
	});

	it('goes back a page when the only member of the last page goes', () => {
		// 21 members, page 2 holds u20 alone
		expect(removeMember(names(21), 'u20', 2)).toMatchObject({ page: 1, focus: 19 });
	});

	it('counts the position on the page shown', () => {
		expect(removeMember(names(30), 'u22', 2)).toMatchObject({ page: 2, focus: 2 });
	});

	it('has nothing to focus when the last member goes (the search box gets it)', () => {
		expect(removeMember(['a'], 'a', 1)).toEqual({ members: [], page: 1, focus: null });
	});

	it('refuses someone not in the group', () => {
		expect(removeMember(['a'], 'b', 1)).toBeNull();
	});
});

describe('nextToAdd', () => {
	it('is the next result still to add after the one just added', () => {
		expect(nextToAdd(['a', 'b', 'c', 'd'], ['a', 'b', 'c'], 'b')).toBe('d');
		expect(nextToAdd(['a', 'b', 'c'], ['b'], 'b')).toBe('c');
	});

	it('is null when no result after it is left to add', () => {
		expect(nextToAdd(['a', 'b', 'c'], ['b', 'c'], 'b')).toBeNull();
		expect(nextToAdd(['a', 'b'], ['a', 'b'], 'b')).toBeNull();
		expect(nextToAdd([], ['x'], 'x')).toBeNull();
	});
});

describe('latestSearch', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	/** A find whose answers the test hands out one by one. */
	function finder() {
		const calls: { term: string; resolve: (v: string) => void; reject: (e: unknown) => void }[] =
			[];
		const find = vi.fn(
			(term: string) =>
				new Promise<string>((resolve, reject) => calls.push({ term, resolve, reject }))
		);
		return { find, calls };
	}

	it('searches once typing pauses, for the last term only', async () => {
		const { find } = finder();
		const s = latestSearch(find, 300);
		const on = { done: vi.fn(), failed: vi.fn() };
		s.ask('a', on);
		await vi.advanceTimersByTimeAsync(200);
		s.ask('al', on);
		await vi.advanceTimersByTimeAsync(299);
		expect(find).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(find.mock.calls).toEqual([['al']]);
	});

	it('hands over only the answer to the latest term (a slow earlier answer is dropped)', async () => {
		const { find, calls } = finder();
		const s = latestSearch(find, 300);
		const on = { done: vi.fn(), failed: vi.fn() };
		s.ask('a', on);
		await vi.advanceTimersByTimeAsync(300);
		s.ask('al', on);
		await vi.advanceTimersByTimeAsync(300);
		calls[1].resolve('for al');
		calls[0].resolve('for a'); // arrives late
		await vi.runAllTimersAsync();
		expect(on.done.mock.calls).toEqual([['for al']]);
		expect(on.failed).not.toHaveBeenCalled();
	});

	it('drops what is pending or in flight once cancelled (an emptied box)', async () => {
		const { find, calls } = finder();
		const s = latestSearch(find, 300);
		const on = { done: vi.fn(), failed: vi.fn() };
		s.ask('a', on);
		await vi.advanceTimersByTimeAsync(300);
		s.ask('ab', on);
		s.cancel();
		await vi.advanceTimersByTimeAsync(1000);
		expect(find.mock.calls).toEqual([['a']]); // 'ab' never ran
		calls[0].resolve('late');
		await vi.runAllTimersAsync();
		expect(on.done).not.toHaveBeenCalled();
	});

	it('reports a failure only for the latest term', async () => {
		const { find, calls } = finder();
		const s = latestSearch(find, 300);
		const on = { done: vi.fn(), failed: vi.fn() };
		s.ask('a', on);
		await vi.advanceTimersByTimeAsync(300);
		s.ask('ab', on);
		await vi.advanceTimersByTimeAsync(300);
		calls[0].reject(new Error('old'));
		calls[1].reject(new Error('new'));
		await vi.runAllTimersAsync();
		expect(on.failed.mock.calls).toEqual([[new Error('new')]]);
		expect(on.done).not.toHaveBeenCalled();
	});

	it('asks again at once with no wait (Try again)', async () => {
		const { find } = finder();
		const s = latestSearch(find, 300);
		s.ask('al', { done: vi.fn(), failed: vi.fn() }, 0);
		await vi.advanceTimersByTimeAsync(0);
		expect(find.mock.calls).toEqual([['al']]);
	});
});
