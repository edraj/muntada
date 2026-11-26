import { afterEach, describe, expect, it, vi } from 'vitest';
import { countCache } from './countCache';
import { PROFILE_TTL_MS } from './profiles';

const answer = (m: Record<string, number>) => async () => new Map(Object.entries(m));

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('countCache', () => {
	it('reads the users it does not hold, once, and holds their numbers', async () => {
		const c = countCache('count');
		const read = vi.fn(answer({ ann: 3, bob: 0 }));
		c.prime(['ann', 'bob', 'ann', 'not a name'], 'k', read);
		expect(read).toHaveBeenCalledWith(['ann', 'bob']);
		await vi.waitFor(() => expect(c.get('ann')).toBe(3));
		expect(c.get('bob')).toBe(0);
		c.prime(['ann', 'bob'], 'k', read);
		expect(read).toHaveBeenCalledTimes(1);
	});

	it('reads again for another key, or once the number is past its age', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const c = countCache('count');
		const read = vi.fn(answer({ ann: 1 }));
		c.prime(['ann'], 'k', read);
		await vi.waitFor(() => expect(c.get('ann')).toBe(1));
		c.prime(['ann'], 'other', read);
		expect(read).toHaveBeenCalledTimes(2);
		vi.setSystemTime(Date.now() + PROFILE_TTL_MS + 1);
		c.prime(['ann'], 'other', read);
		expect(read).toHaveBeenCalledTimes(3);
	});

	it('a failed read: the fallback fills in a number never read, keeps one read before, and the next prime asks again', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.useFakeTimers({ toFake: ['Date'] });
		const c = countCache('count', (due) => new Map(due.map((u) => [u, 0])));
		c.prime(['ann'], 'k', answer({ ann: 4 }));
		await vi.waitFor(() => expect(c.get('ann')).toBe(4));
		vi.setSystemTime(Date.now() + PROFILE_TTL_MS + 1);
		const fail = vi.fn(async () => {
			throw new Error('refused');
		});
		c.prime(['ann', 'bob'], 'k', fail);
		await vi.waitFor(() => expect(c.get('bob')).toBe(0));
		expect(c.get('ann')).toBe(4);
		c.prime(['ann', 'bob'], 'k', fail);
		expect(fail).toHaveBeenCalledTimes(2);
	});

	it('forget drops every number, and an answer for a forgotten read is not taken', async () => {
		const c = countCache('count');
		let done: (m: Map<string, number>) => void = () => {};
		c.prime(['ann'], 'k', () => new Promise((r) => (done = r)));
		c.forget();
		done(new Map([['ann', 9]]));
		await Promise.resolve();
		expect(c.get('ann')).toBeUndefined();
	});
});
