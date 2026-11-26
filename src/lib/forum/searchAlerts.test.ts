import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		getEntry: vi.fn(),
		create: vi.fn(),
		remove: vi.fn()
	},
	invalidateEveryTab: vi.fn()
}));

vi.mock('$lib/dmart/client', async (orig) => ({
	DmartError: (await orig<typeof import('$lib/dmart/client')>()).DmartError,
	...h.client
}));
vi.mock('$lib/state/cache.svelte', () => ({
	cached: vi.fn(),
	invalidateEveryTab: h.invalidateEveryTab
}));

import { DmartError } from '$lib/dmart/client';
import { SEARCH_ALERTS_MAX, SEARCH_ALERT_SLOTS } from '$lib/model/searchAlerts';
import type { SearchAlert } from '$lib/model/types';
import {
	forgetSearchAlerts,
	listSearchAlerts,
	probeSearchAlerts,
	removeSearchAlert,
	saveSearchAlert,
	savedAlertFor
} from './searchAlerts';

beforeEach(() => {
	vi.resetAllMocks();
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

const rec = (query: string, since: string, extra: Record<string, unknown> = {}, slot = 'fs_0') => ({
	shortname: slot,
	subpath: '/follows/alice',
	attributes: { payload: { body: { kind: 'search', query, state: 'following', since, ...extra } } }
});
const alert = (query: string, key = 'fs_0'): SearchAlert => ({
	key,
	query,
	category: null,
	tag: null,
	since: new Date(0)
});

describe('search alerts', () => {
	it('are ready once the marker is there; a forum without it needs the update', async () => {
		h.client.getEntry.mockResolvedValue({ shortname: 'search_alerts_ready' });
		expect(await probeSearchAlerts()).toBe('ready');
		expect(h.client.getEntry).toHaveBeenCalledWith('content', '/settings', 'search_alerts_ready');
		h.client.getEntry.mockResolvedValue(null);
		expect(await probeSearchAlerts()).toBe('needs_update');
		h.client.getEntry.mockRejectedValue(new Error('down'));
		expect(await probeSearchAlerts()).toBe('unknown');
	});

	it("are read from the member's own folder, newest first, other follows left out", async () => {
		h.client.query.mockResolvedValue({
			records: [
				rec('rice', '2026-12-01T00:00:00Z', { category: 'kitchen' }),
				rec('tea', '2026-12-05T00:00:00Z', {}, 'fs_1'),
				{
					shortname: 'fc_x',
					subpath: '/follows/alice',
					attributes: { payload: { body: { kind: 'category', target: 'x', state: 'following' } } }
				}
			],
			total: 3
		});
		const got = await listSearchAlerts('alice');
		expect(got.map((a) => [a.query, a.category])).toEqual([
			['tea', null],
			['rice', 'kitchen']
		]);
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/follows/alice',
				exact_subpath: true,
				filter_schema_names: ['follow_record'],
				// the slots only: what the plugin reads
				filter_shortnames: [...SEARCH_ALERT_SLOTS],
				search: '@payload.body.kind:search'
			})
		);
		expect(await listSearchAlerts('not a name')).toEqual([]);
	});

	it('are saved once, in the first free slot, up to the most a member keeps', async () => {
		await saveSearchAlert('alice', { query: 'Rice  cooker', category: 'kitchen' }, [
			alert('tea', 'fs_0'),
			alert('rice', 'fs_2')
		]);
		expect(h.client.create).toHaveBeenCalledWith('content', '/follows/alice', 'fs_1', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'follow_record',
				body: expect.objectContaining({
					kind: 'search',
					query: 'Rice cooker',
					category: 'kitchen'
				})
			}
		});
		expect(h.invalidateEveryTab).toHaveBeenCalledWith('/follows/alice');
		// saved already (as read, or in another tab): nothing new
		h.client.create.mockClear();
		await saveSearchAlert('alice', { query: 'cooker RICE', category: 'kitchen' }, [
			{ ...alert('rice cooker', 'fs_0') },
			{ ...alert('rice cooker', 'fs_1'), category: 'kitchen' }
		]);
		expect(h.client.create).not.toHaveBeenCalled();
		// another tab took the slot meanwhile: the next one; or it saved this very search
		h.client.create.mockRejectedValueOnce(new DmartError('entry exists', 400, 'request'));
		await saveSearchAlert('alice', { query: 'tea' }, []);
		expect(h.client.create.mock.calls.map((c) => c[2])).toEqual(['fs_0', 'fs_1']);
		h.client.create.mockClear();
		h.client.create.mockRejectedValueOnce(new DmartError('entry exists', 400, 'request'));
		h.client.query.mockResolvedValueOnce({
			records: [rec('tea', '2026-12-05T00:00:00Z')],
			total: 1
		});
		await expect(saveSearchAlert('alice', { query: 'TEA' }, [])).resolves.toBeUndefined();
		expect(h.client.create).toHaveBeenCalledTimes(1);
		// refused: no words, and one too many
		await expect(saveSearchAlert('alice', { query: ' OR ' }, [])).rejects.toThrow();
		const full = Array.from({ length: SEARCH_ALERTS_MAX }, (_, i) => alert(`w${i}`, `fs_${i}`));
		await expect(saveSearchAlert('alice', { query: 'one more' }, full)).rejects.toThrow();
	});

	it('are all removed before the account is deleted, whatever their names', async () => {
		h.client.query.mockResolvedValue({
			records: [
				rec('rice', '2026-12-01T00:00:00Z'),
				rec('tea', '2026-12-05T00:00:00Z', {}, 'fs_x')
			],
			total: 2
		});
		h.client.remove.mockResolvedValueOnce(undefined);
		h.client.remove.mockRejectedValueOnce(new DmartError('missing', 404, 'request', 404));
		await forgetSearchAlerts('alice');
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({ subpath: '/follows/alice', search: '@payload.body.kind:search' })
		);
		expect(h.client.query.mock.calls[0][0].filter_shortnames).toBeUndefined();
		expect(h.client.remove.mock.calls.map((c) => c[2])).toEqual(['fs_0', 'fs_x']);
		expect(h.invalidateEveryTab).toHaveBeenCalledWith('/follows/alice');
	});

	it('are removed by key; one gone already is fine', async () => {
		await removeSearchAlert('alice', 'fs_0123456789abcdef');
		expect(h.client.remove).toHaveBeenCalledWith(
			'content',
			'/follows/alice',
			'fs_0123456789abcdef'
		);
		h.client.remove.mockRejectedValue(new DmartError('missing', 404, 'request', 404));
		await expect(removeSearchAlert('alice', 'fs_0123456789abcdef')).resolves.toBeUndefined();
		h.client.remove.mockRejectedValue(new DmartError('nope', 401, 'auth', 401));
		await expect(removeSearchAlert('alice', 'fs_0123456789abcdef')).rejects.toThrow();
	});

	it('tell the search on the page apart from the saved ones by what it finds', () => {
		const saved = [alert('rice cooker', 'fs_0'), alert('tea', 'fs_1')];
		expect(savedAlertFor(saved, { query: 'Cooker rice' })?.query).toBe('rice cooker');
		expect(savedAlertFor(saved, { query: 'rice', category: 'kitchen' })).toBeNull();
		expect(savedAlertFor(undefined, { query: 'tea' })).toBeNull();
	});
});
