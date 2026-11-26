import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { InboxItem } from '$lib/forum/notifications';
import type { LiveEvent } from './live.svelte';

const h = vi.hoisted(() => ({
	svc: {
		listMyNotifications: vi.fn(),
		countUnread: vi.fn(),
		markRead: vi.fn(async () => {}),
		markManyRead: vi.fn(async () => {}),
		markAllRead: vi.fn(async () => {}),
		notificationPath: vi.fn(() => '/t/general/t1')
	},
	listeners: new Set<(e: LiveEvent) => void>(),
	session: { user: { shortname: 'alice' } as { shortname: string } | null },
	toast: vi.fn(),
	goto: vi.fn(async () => {}),
	invalidate: vi.fn(),
	// the member's mutes (quick wins §3), as mutes.svelte has them
	muted: { members: [] as string[], categories: [] as string[] },
	muteListeners: new Set<() => void>(),
	// the member's notification settings (round 3), as notifyPrefs.svelte has them
	prefs: {
		off: [] as string[],
		quiet: { on: false, from: '22:00', to: '07:00', tz: '' }
	},
	prefsListeners: new Set<() => void>()
}));

vi.mock('$lib/forum/notifications', () => h.svc);
vi.mock('$lib/forum/profiles', () => ({ getProfile: vi.fn(async () => null) }));
vi.mock('./live.svelte', () => ({
	live: {
		on: (fn: (e: LiveEvent) => void) => {
			h.listeners.add(fn);
			return () => h.listeners.delete(fn);
		}
	}
}));
vi.mock('./session.svelte', () => ({ session: h.session }));
vi.mock('./mutes.svelte', () => ({
	mutes: {
		get list() {
			return h.muted;
		},
		load: vi.fn(async () => h.muted),
		onChange: (fn: () => void) => {
			h.muteListeners.add(fn);
			return () => h.muteListeners.delete(fn);
		}
	}
}));
vi.mock('./notifyPrefs.svelte', () => ({
	notifyPrefs: {
		get prefs() {
			return h.prefs;
		},
		load: vi.fn(async () => h.prefs),
		onChange: (fn: () => void) => {
			h.prefsListeners.add(fn);
			return () => h.prefsListeners.delete(fn);
		}
	}
}));
vi.mock('./cache.svelte', () => ({ invalidate: h.invalidate }));
vi.mock('svelte-sonner', () => ({ toast: h.toast }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('svelte-i18n', async () => {
	const { readable } = await import('svelte/store');
	const t = (k: string, o?: { values?: Record<string, unknown> }) =>
		o?.values ? `${k} ${JSON.stringify(o.values)}` : k;
	return { _: readable(t) };
});

import en from '$lib/i18n/en/engage.json';
import ar from '$lib/i18n/ar/engage.json';
import enTopics from '$lib/i18n/en/followtopics.json';
import arTopics from '$lib/i18n/ar/followtopics.json';
import enDup from '$lib/i18n/en/duplicates.json';
import arDup from '$lib/i18n/ar/duplicates.json';
import enSearch from '$lib/i18n/en/searchalerts.json';
import arSearch from '$lib/i18n/ar/searchalerts.json';
import {
	notificationPhraseKey,
	notificationPhraseValues,
	notifications
} from './notifications.svelte';

const item = (shortname: string, read = false): InboxItem => ({
	shortname,
	kind: 'reply',
	actor: 'bob',
	target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
	excerpt: 'hello',
	read,
	createdAt: new Date(0),
	action: null
});

const event = (subpath: string, shortname: string, action_type = 'create'): LiveEvent => ({
	space: 'montada',
	subpath,
	shortname,
	action_type,
	owner_shortname: 'bob'
});
const emit = (e: LiveEvent) => h.listeners.forEach((fn) => fn(e));

let stop: (() => void) | null = null;

beforeEach(() => {
	vi.clearAllMocks();
	h.session.user = { shortname: 'alice' };
	h.muted = { members: [], categories: [] };
	h.prefs = { off: [], quiet: { on: false, from: '22:00', to: '07:00', tz: '' } };
	h.svc.listMyNotifications.mockResolvedValue([item('n2'), item('n1', true)]);
	h.svc.countUnread.mockResolvedValue(1);
});
afterEach(() => {
	stop?.();
	stop = null;
	vi.useRealTimers();
});

describe('notifications store', () => {
	it('watch() loads the inbox and the unread count', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		expect(notifications.items.map((n) => n.shortname)).toEqual(['n2', 'n1']);
		expect(notifications.unread).toBe(1);
	});

	it('markRead updates the item and the count at once, and reverts if dmart refuses', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		await notifications.markRead(notifications.items[0]);
		expect(h.svc.markRead).toHaveBeenCalledTimes(1);
		expect(notifications.items[0].read).toBe(true);
		expect(notifications.unread).toBe(0);

		h.svc.listMyNotifications.mockResolvedValue([item('n3')]);
		await notifications.load();
		h.svc.markRead.mockRejectedValueOnce(new Error('no update access'));
		await expect(notifications.markRead(notifications.items[0])).rejects.toThrow();
		expect(notifications.items[0].read).toBe(false);
		expect(notifications.unread).toBe(1);
	});

	it('markManyRead marks a merged row at once in one request, and reloads if dmart refuses', async () => {
		h.svc.listMyNotifications.mockResolvedValue([item('n3'), item('n2'), item('n1', true)]);
		h.svc.countUnread.mockResolvedValue(2);
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		const [n3, n2, n1] = notifications.items;
		await notifications.markManyRead([n3, n2, n1]);
		// only the unread ones are sent
		expect(h.svc.markManyRead).toHaveBeenCalledTimes(1);
		expect(h.svc.markManyRead).toHaveBeenCalledWith([n3, n2]);
		expect(h.svc.markRead).not.toHaveBeenCalled();
		expect(notifications.items.every((n) => n.read)).toBe(true);
		expect(notifications.unread).toBe(0);

		// refused: dmart may have marked some of them, so the inbox is read back
		await notifications.load();
		const calls = h.svc.listMyNotifications.mock.calls.length;
		h.svc.listMyNotifications.mockResolvedValue([item('n3', true), item('n2'), item('n1', true)]);
		h.svc.countUnread.mockResolvedValue(1);
		h.svc.markManyRead.mockRejectedValueOnce(new Error('no update access'));
		await expect(notifications.markManyRead(notifications.items.slice(0, 2))).rejects.toThrow();
		expect(h.svc.listMyNotifications.mock.calls.length).toBe(calls + 1);
		expect(notifications.items.map((n) => n.read)).toEqual([true, false, true]);
		expect(notifications.unread).toBe(1);
	});

	it('markAllRead marks everything read at once, then reads the inbox back once', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		const calls = h.svc.listMyNotifications.mock.calls.length;
		h.svc.listMyNotifications.mockResolvedValue([item('n2', true), item('n1', true)]);
		h.svc.countUnread.mockResolvedValue(0);
		const done = notifications.markAllRead();
		expect(notifications.items.every((n) => n.read)).toBe(true);
		expect(notifications.unread).toBe(0);
		await done;
		expect(h.svc.markAllRead).toHaveBeenCalledTimes(1);
		expect(h.svc.listMyNotifications.mock.calls.length).toBe(calls + 1);
		expect(notifications.items.every((n) => n.read)).toBe(true);
		expect(notifications.unread).toBe(0);
	});

	it('markAllRead ignores the inbox events it causes while it runs: the count never jumps back', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		vi.useFakeTimers();
		const calls = h.svc.listMyNotifications.mock.calls.length;
		let finish = () => {};
		h.svc.markAllRead.mockImplementationOnce(
			() => new Promise<void>((resolve) => (finish = resolve))
		);
		// a reload already due when the run starts would bring the old states back too
		emit(event('/notifications/alice', 'n2', 'update'));
		const done = notifications.markAllRead();
		emit(event('/notifications/alice', 'n2', 'update'));
		emit(event('/notifications/alice', 'n5', 'update'));
		await vi.advanceTimersByTimeAsync(1000);
		expect(h.svc.listMyNotifications.mock.calls.length).toBe(calls); // dmart still says unread
		expect(notifications.unread).toBe(0);

		h.svc.listMyNotifications.mockResolvedValue([item('n2', true), item('n1', true)]);
		h.svc.countUnread.mockResolvedValue(0);
		finish();
		await done;
		await vi.advanceTimersByTimeAsync(1000);
		vi.useRealTimers();
		expect(h.svc.listMyNotifications.mock.calls.length).toBe(calls + 1); // once, at the end
		expect(notifications.unread).toBe(0);

		// after the run, inbox events reload as before
		vi.useFakeTimers();
		emit(event('/notifications/alice', 'n6'));
		await vi.advanceTimersByTimeAsync(1000);
		vi.useRealTimers();
		expect(h.svc.listMyNotifications.mock.calls.length).toBe(calls + 2);
	});

	it('markAllRead reads the inbox back and rethrows when some could not be marked', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		h.svc.markAllRead.mockRejectedValueOnce(
			new Error('1 notification(s) could not be marked read')
		);
		await expect(notifications.markAllRead()).rejects.toThrow('could not be marked read');
		expect(notifications.items.map((n) => n.read)).toEqual([false, true]);
		expect(notifications.unread).toBe(1);
	});

	it('reloads once for a burst of inbox events and toasts the new notification', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		vi.useFakeTimers();
		h.svc.listMyNotifications.mockResolvedValue([item('n9'), item('n2'), item('n1', true)]);
		h.svc.countUnread.mockResolvedValue(2);
		const calls = h.svc.listMyNotifications.mock.calls.length;

		emit(event('/c/pub/general', 'x')); // not my inbox
		emit(event('/notifications/bob', 'y')); // someone else's inbox
		emit(event('/notifications/alice', 'n9'));
		emit(event('/notifications/alice', 'n2', 'update'));
		await vi.advanceTimersByTimeAsync(1000);
		vi.useRealTimers();

		await vi.waitFor(() => expect(notifications.unread).toBe(2));
		expect(h.svc.listMyNotifications.mock.calls.length).toBe(calls + 1);
		expect(notifications.items[0].shortname).toBe('n9');
		await vi.waitFor(() => expect(h.toast).toHaveBeenCalledTimes(1));
		expect(String(h.toast.mock.calls[0][0])).toContain('engage.notif_reply');
	});

	// LIVE-1: the socket hears only the inbox, so a new notification is also the signal that the
	// post it points at changed (a reply on my thread, a lock, an accepted answer).
	it('refreshes the posts that newly arrived notifications point at', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		expect(h.invalidate).not.toHaveBeenCalled(); // the first load is not news
		vi.useFakeTimers();
		const lock: InboxItem = {
			...item('n8'),
			kind: 'moderation',
			action: 'locked',
			target: { subpath: '/c/pub/qa', shortname: 't7' }
		};
		const junk: InboxItem = { ...item('n7'), target: { subpath: '/', shortname: '' } };
		h.svc.listMyNotifications.mockResolvedValue([
			item('n9', true),
			lock,
			junk,
			item('n2'),
			item('n1', true)
		]);
		emit(event('/notifications/alice', 'n9'));
		emit(event('/notifications/alice', 'n8'));
		emit(event('/notifications/alice', 'n7'));
		await vi.advanceTimersByTimeAsync(1000);
		vi.useRealTimers();

		await vi.waitFor(() => expect(h.invalidate).toHaveBeenCalledTimes(2));
		// the reply (its thread page and its own attachments) and the locked thread (and its replies)
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/general/t1/r1');
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/qa/t7');
		// n2 was already listed: not news; n7 points nowhere a post can be
	});

	it('hides the alerts of ignored members and muted categories, but never moderation alerts', async () => {
		h.muted = { members: ['carol'], categories: ['quiet'] };
		const fromCarol: InboxItem = { ...item('n5'), actor: 'carol' };
		const inQuiet: InboxItem = {
			...item('n4'),
			target: { subpath: '/c/pub/quiet/t2', shortname: 'r9' }
		};
		const modByCarol: InboxItem = {
			...item('n3'),
			kind: 'moderation',
			action: 'locked',
			actor: 'carol',
			target: { subpath: '/c/pub/quiet', shortname: 't2' }
		};
		h.svc.listMyNotifications.mockResolvedValue([fromCarol, inQuiet, modByCarol, item('n2')]);
		h.svc.countUnread.mockResolvedValue(2);
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		expect(notifications.items.map((n) => n.shortname)).toEqual(['n3', 'n2']);
		// the count leaves out what the bell hides: it is handed the same rule
		const hides = h.svc.countUnread.mock.calls.at(-1)?.[0] as (n: InboxItem) => boolean;
		expect([fromCarol, inQuiet, modByCarol, item('n2')].map(hides)).toEqual([
			true,
			true,
			false,
			false
		]);
		expect(notifications.unread).toBe(2);
	});

	it('counts without a rule when nothing is muted, and pages by every alert read', async () => {
		h.svc.listMyNotifications.mockResolvedValue(
			Array.from({ length: 20 }, (_, i) => ({ ...item(`n${i}`), actor: 'carol' }))
		);
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		expect(h.svc.countUnread.mock.calls.at(-1)?.[0]).toBeUndefined();
		// ignoring carol hides the whole page, but Load more goes on after the 20 read
		h.muted = { members: ['carol'], categories: [] };
		expect(notifications.items).toEqual([]);
		expect(notifications.hasMore).toBe(true);
		// a further page all hidden too is read past, up to one that shows something
		h.svc.listMyNotifications
			.mockResolvedValueOnce(
				Array.from({ length: 20 }, (_, i) => ({ ...item(`m${i}`), actor: 'carol' }))
			)
			.mockResolvedValueOnce([item('n99')]);
		await notifications.more();
		expect(h.svc.listMyNotifications.mock.calls.slice(-2)).toEqual([
			[{ offset: 20, limit: 20 }],
			[{ offset: 40, limit: 20 }]
		]);
		expect(notifications.items.map((n) => n.shortname)).toEqual(['n99']);
		expect(notifications.hasMore).toBe(false);
	});

	it('reloads the count when the mutes change, and toasts no hidden alert', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		const calls = h.svc.countUnread.mock.calls.length;
		h.muted = { members: ['bob'], categories: [] };
		h.svc.countUnread.mockResolvedValue(0);
		h.muteListeners.forEach((fn) => fn());
		await vi.waitFor(() => expect(h.svc.countUnread.mock.calls.length).toBe(calls + 1));
		await vi.waitFor(() => expect(notifications.unread).toBe(0));

		vi.useFakeTimers();
		h.svc.listMyNotifications.mockResolvedValue([item('n9'), item('n2'), item('n1', true)]);
		emit(event('/notifications/alice', 'n9'));
		await vi.advanceTimersByTimeAsync(1000);
		vi.useRealTimers();
		await vi.waitFor(() => expect(notifications.items).toEqual([]));
		expect(h.toast).not.toHaveBeenCalled(); // n9 is from bob, whom alice ignores
	});

	it('hides the groups the settings switch off, never moderation, and counts and toasts alike', async () => {
		h.prefs = { ...h.prefs, off: ['replies', 'other'] };
		const reply = item('n6');
		const mention: InboxItem = { ...item('n5'), kind: 'mention' };
		const published: InboxItem = {
			...item('n4'),
			kind: 'moderation',
			action: 'published_reply'
		};
		const locked: InboxItem = { ...item('n3'), kind: 'moderation', action: 'locked' };
		// a kind this version doesn't know is in Other
		const unknown = { ...item('n2'), kind: 'something_new' } as unknown as InboxItem;
		h.svc.listMyNotifications.mockResolvedValue([reply, mention, published, locked, unknown]);
		h.svc.countUnread.mockResolvedValue(2);
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		expect(notifications.items.map((n) => n.shortname)).toEqual(['n5', 'n3']);
		// dmart leaves them out too, in the list and the count (however many pile up unread)
		const clauses =
			'-@payload.body.kind:reply|side_reply|follow_reply -@payload.body.action:published_reply ' +
			'@payload.body.kind:reply|side_reply|follow_reply|mention|quote|accepted|follow_thread|follow_search|moderation|duplicate';
		expect(h.svc.listMyNotifications.mock.calls.at(-1)?.[0]).toEqual({
			limit: 20,
			search: clauses
		});
		expect(h.svc.countUnread.mock.calls.at(-1)?.[1]).toBe(clauses);
		// and "Load more" reads on with them
		h.svc.listMyNotifications.mockResolvedValueOnce([]);
		await notifications.more();
		expect(h.svc.listMyNotifications.mock.calls.at(-1)?.[0]).toEqual({
			offset: 5,
			limit: 20,
			search: clauses
		});
		const hides = h.svc.countUnread.mock.calls.at(-1)?.[0] as (n: InboxItem) => boolean;
		expect([reply, mention, published, locked, unknown].map(hides)).toEqual([
			true,
			false,
			true,
			false,
			true
		]);

		// switched back on: the alerts were only hidden, and show again (the count reloads)
		const calls = h.svc.countUnread.mock.calls.length;
		h.prefs = { ...h.prefs, off: [] };
		h.prefsListeners.forEach((fn) => fn());
		await vi.waitFor(() => expect(h.svc.countUnread.mock.calls.length).toBe(calls + 1));
		expect(h.svc.countUnread.mock.calls.at(-1)).toEqual([undefined]);
		expect(h.svc.listMyNotifications.mock.calls.at(-1)?.[0]).toEqual({ limit: 20 });
		expect(notifications.items).toHaveLength(5);

		// a live alert of a group switched off is no pop-up
		h.prefs = { ...h.prefs, off: ['mentions'] };
		vi.useFakeTimers();
		h.svc.listMyNotifications.mockResolvedValue([{ ...item('n9'), kind: 'quote' }, reply]);
		emit(event('/notifications/alice', 'n9'));
		await vi.advanceTimersByTimeAsync(1000);
		vi.useRealTimers();
		await vi.waitFor(() => expect(notifications.items.map((n) => n.shortname)).toEqual(['n6']));
		expect(h.toast).not.toHaveBeenCalled();
	});

	it('stops following and forgets the inbox when the last watcher stops', async () => {
		stop = notifications.watch('alice');
		await vi.waitFor(() => expect(notifications.loaded).toBe(true));
		stop();
		stop = null;
		expect(h.listeners.size).toBe(0);
		expect(h.muteListeners.size).toBe(0);
		expect(h.prefsListeners.size).toBe(0);
		expect(notifications.items).toEqual([]);
		expect(notifications.unread).toBe(0);
	});
});

describe('notificationPhraseKey', () => {
	it('warnings and suspensions read their words from their own area', () => {
		for (const action of ['warned', 'suspended', 'unsuspended'] as const)
			expect(notificationPhraseKey({ kind: 'moderation', action })).toBe(
				`suspensions.notif_${action}`
			);
		expect(notificationPhraseKey({ kind: 'moderation', action: 'pinned' })).toBe(
			'engage.notif_moderation_pinned'
		);
	});

	it('duplicate reads its words from its own area', () => {
		expect(notificationPhraseKey({ kind: 'duplicate', action: null })).toBe(
			'duplicates.notif_duplicate'
		);
		expect(enDup.notif_duplicate).toBeTruthy();
		expect(arDup.notif_duplicate).toBeTruthy();
	});

	it('follow_thread reads its words from its own area, by what the member follows', () => {
		const keys = [
			notificationPhraseKey({ kind: 'follow_thread', action: null, via: 'category' }),
			notificationPhraseKey({ kind: 'follow_thread', action: null, via: 'tag' }),
			notificationPhraseKey({ kind: 'follow_thread', action: null })
		];
		expect(keys).toEqual([
			'followtopics.notif_follow_thread_category',
			'followtopics.notif_follow_thread_tag',
			'followtopics.notif_follow_thread'
		]);
		for (const k of keys) {
			const name = k.replace(/^followtopics\./, '');
			expect(Object.keys(enTopics)).toContain(name);
			expect(Object.keys(arTopics)).toContain(name);
		}
	});

	it('follow_search reads its words from its own area, with the saved words isolated', () => {
		const key = notificationPhraseKey({ kind: 'follow_search', action: null });
		expect(key).toBe('searchalerts.notif_follow_search');
		expect(enSearch.notif_follow_search).toContain('{query}');
		expect(arSearch.notif_follow_search).toContain('{query}');
		expect(notificationPhraseValues({ kind: 'follow_search', query: 'رز' })).toEqual({
			values: { query: '⁨رز⁩' }
		});
		expect(notificationPhraseValues({ kind: 'follow_thread' })).toBeUndefined();
	});

	it('follow_reply maps to a phrase that exists in both locales', () => {
		const key = notificationPhraseKey({ kind: 'follow_reply', action: null });
		const name = key.replace(/^engage\./, '');
		expect(Object.keys(en)).toContain(name);
		expect(Object.keys(ar)).toContain(name);
	});
});
