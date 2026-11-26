import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		create: vi.fn(async () => ({})),
		update: vi.fn(async () => {}),
		remove: vi.fn(async () => {}),
		removeOnUnload: vi.fn()
	}
}));
vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<typeof import('$lib/dmart/client')>()),
	...h.client
}));

import { DmartError } from '$lib/dmart/client';
import {
	fetchOnline,
	removePresence,
	removePresenceOnUnload,
	startPresence,
	touchPresence
} from './presence';

beforeEach(() => {
	vi.resetAllMocks(); // back to the defaults above, with no leftover once-values
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

describe('fetchOnline', () => {
	it('asks for presence entries touched inside the window, newest first', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{ subpath: 'profiles/alice', shortname: 'presence' },
				{ subpath: '/profiles/bob', shortname: 'presence' },
				{ subpath: '/profiles/carol/x', shortname: 'presence' }
			],
			total: 3
		});
		const users = await fetchOnline(new Date('2026-11-30T22:47:17Z'));
		expect(h.client.query).toHaveBeenCalledWith({
			subpath: '/profiles',
			filter_types: ['content'],
			filter_shortnames: ['presence'],
			search: `@updated_at:[${Date.parse('2026-11-30T22:42:17Z')} 32503679999000]`,
			sort_by: 'updated_at',
			sort_type: 'descending',
			limit: 100
		});
		expect(users).toEqual(['alice', 'bob']);
	});
});

describe('startPresence', () => {
	const at = ['content', '/profiles/alice', 'presence', { is_active: true }];
	/** dmart 1.8.2's answer to a create whose shortname is taken. */
	const taken = () => new DmartError('entry exists', 400, 'request', 400);

	it('creates the record when the update finds none, and says so', async () => {
		h.client.update.mockRejectedValueOnce(new DmartError('x', 220));
		expect(await startPresence('alice')).toBe('created');
		expect(h.client.create).toHaveBeenCalledWith(...at);
	});
	it('only updates when the record exists, and says so', async () => {
		expect(await startPresence('alice')).toBe('updated');
		expect(h.client.update).toHaveBeenCalledWith(...at);
		expect(h.client.create).not.toHaveBeenCalled();
	});
	it('updates after all when another tab created the record first', async () => {
		h.client.update.mockRejectedValueOnce(new DmartError('x', 220));
		h.client.create.mockRejectedValueOnce(taken());
		expect(await startPresence('alice')).toBe('created'); // it was missing when this start began
		expect(h.client.update).toHaveBeenCalledTimes(2);
		expect(h.client.update).toHaveBeenLastCalledWith(...at);
		const [update1, update2] = h.client.update.mock.invocationCallOrder;
		const [create1] = h.client.create.mock.invocationCallOrder;
		expect(update1).toBeLessThan(create1);
		expect(create1).toBeLessThan(update2);
	});
	it('rethrows when that update finds the record gone again', async () => {
		h.client.update
			.mockRejectedValueOnce(new DmartError('x', 220))
			.mockRejectedValueOnce(new DmartError('x', 220));
		h.client.create.mockRejectedValueOnce(taken());
		await expect(startPresence('alice')).rejects.toThrow('x');
	});
	it('rethrows any other create error', async () => {
		h.client.update.mockRejectedValueOnce(new DmartError('x', 220));
		h.client.create.mockRejectedValueOnce(new DmartError('denied', 401, 'auth', 401));
		await expect(startPresence('alice')).rejects.toThrow('denied');
		expect(h.client.update).toHaveBeenCalledTimes(1);
	});
});

describe('touchPresence', () => {
	it('is true after an update', async () => {
		expect(await touchPresence('alice')).toBe(true);
	});
	it('is false, without creating, when the record is gone', async () => {
		h.client.update.mockRejectedValueOnce(new DmartError('x', 220));
		expect(await touchPresence('alice')).toBe(false);
		expect(h.client.create).not.toHaveBeenCalled();
	});
	it('rethrows other errors', async () => {
		h.client.update.mockRejectedValueOnce(new DmartError('x', 0));
		await expect(touchPresence('alice')).rejects.toThrow('x');
	});
});

describe('removePresence', () => {
	it('counts a missing record as done', async () => {
		h.client.remove.mockRejectedValueOnce(new DmartError('x', 404));
		await expect(removePresence('alice')).resolves.toBeUndefined();
	});
});

describe('removePresenceOnUnload', () => {
	it('sends the delete of my presence entry as the tab closes', () => {
		removePresenceOnUnload('alice');
		expect(h.client.removeOnUnload).toHaveBeenCalledTimes(1);
		expect(h.client.removeOnUnload).toHaveBeenCalledWith('content', '/profiles/alice', 'presence');
	});
});
