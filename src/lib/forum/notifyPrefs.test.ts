/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		constructor(
			message: string,
			readonly code: number,
			readonly type = 'request',
			readonly status = 400
		) {
			super(message);
		}
	}
	return {
		DmartError,
		entries: new Map<string, any>(),
		getEntry: vi.fn(),
		create: vi.fn(),
		patch: vi.fn(),
		invalidateEveryTab: vi.fn()
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	getEntry: h.getEntry,
	create: h.create,
	patch: h.patch
}));
vi.mock('$lib/state/cache.svelte', () => ({
	cached: vi.fn(),
	invalidateEveryTab: h.invalidateEveryTab
}));

import { DEFAULT_NOTIFY_PREFS, withGroup, withQuiet } from '$lib/model/notifyPrefs';
import { fetchNotifyPrefs, probeNotifyPrefs, saveNotifyPrefs } from './notifyPrefs';

const at = (sp: string, sn: string) => `${sp}/${sn}`;

beforeEach(() => {
	vi.clearAllMocks();
	h.entries.clear();
	h.getEntry.mockImplementation(async (_rt: string, sp: string, sn: string) => {
		return h.entries.get(at(sp, sn)) ?? null;
	});
	h.create.mockImplementation(async (_rt: string, sp: string, sn: string, attrs: any) => {
		if (h.entries.has(at(sp, sn))) throw new h.DmartError('entry exists', 400);
		h.entries.set(at(sp, sn), { shortname: sn, payload: attrs.payload });
	});
	h.patch.mockImplementation(async (_rt: string, sp: string, sn: string, attrs: any) => {
		const e = h.entries.get(at(sp, sn));
		if (!e) throw new h.DmartError('not found', 220, 'request', 404);
		e.payload = { ...e.payload, body: attrs.payload.body };
	});
});

describe('notification settings in dmart', () => {
	it('read as the defaults when there are none, or the forum predates them', async () => {
		expect(await fetchNotifyPrefs('dalia')).toEqual({ prefs: DEFAULT_NOTIFY_PREFS, exists: false });
		h.getEntry.mockRejectedValueOnce(new h.DmartError('no access', 401, 'request', 401));
		expect(await fetchNotifyPrefs('dalia')).toEqual({ prefs: DEFAULT_NOTIFY_PREFS, exists: false });
		h.getEntry.mockRejectedValueOnce(new h.DmartError('down', 500, 'request', 500));
		await expect(fetchNotifyPrefs('dalia')).rejects.toThrow('down');
		expect(await fetchNotifyPrefs('../x')).toEqual({ prefs: DEFAULT_NOTIFY_PREFS, exists: false });
	});

	it('are created, then updated with every field, falling back when another tab got there first', async () => {
		const off = withGroup(DEFAULT_NOTIFY_PREFS, 'follows', false);
		await saveNotifyPrefs('dalia', off, false);
		expect(h.create).toHaveBeenCalledWith('content', '/prefs/dalia', 'notify', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'notify_prefs',
				body: { off: ['follows'], quiet: { on: false, from: '22:00', to: '07:00', tz: '' } }
			}
		});
		expect(h.invalidateEveryTab).toHaveBeenCalledWith('/prefs/dalia');
		expect(await fetchNotifyPrefs('dalia')).toEqual({ prefs: off, exists: true });

		// read as missing in this tab, but there: the create falls back to an update
		const quiet = withQuiet(off, { on: true, tz: 'Asia/Baghdad' });
		await saveNotifyPrefs('dalia', quiet, false);
		expect(h.patch).toHaveBeenLastCalledWith('content', '/prefs/dalia', 'notify', {
			payload: {
				content_type: 'json',
				body: {
					off: ['follows'],
					quiet: { on: true, from: '22:00', to: '07:00', tz: 'Asia/Baghdad' }
				}
			}
		});
		// switched back on: `off` is sent empty, not left out
		await saveNotifyPrefs('dalia', withGroup(quiet, 'follows', true), true);
		expect(h.patch.mock.calls.at(-1)?.[3].payload.body.off).toEqual([]);
		expect((await fetchNotifyPrefs('dalia')).prefs.off).toEqual([]);

		// read as there, but removed meanwhile: the update falls back to a create
		h.entries.clear();
		await saveNotifyPrefs('dalia', off, true);
		expect((await fetchNotifyPrefs('dalia')).prefs).toEqual(off);
	});

	it('are offered once Update forum wrote their marker', async () => {
		expect(await probeNotifyPrefs()).toBe('needs_update');
		h.entries.set('/settings/notify_prefs_ready', { shortname: 'notify_prefs_ready' });
		expect(await probeNotifyPrefs()).toBe('ready');
		h.getEntry.mockRejectedValueOnce(new h.DmartError('down', 500, 'request', 500));
		expect(await probeNotifyPrefs()).toBe('unknown');
	});
});
