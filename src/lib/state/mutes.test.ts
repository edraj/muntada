import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MuteList } from '$lib/model/types';
import type { StoredMutes } from '$lib/forum/mutes';

const h = await vi.hoisted(async () => {
	const { SvelteMap } = await import('svelte/reactivity');
	const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
	// Reactive like the real session: the mute state derives the member's read from it.
	const s = new SvelteMap<string, unknown>([
		['isMember', true],
		['user', { shortname: 'alice' }]
	]);
	return {
		fetchMutes: vi.fn(),
		saveMutes: vi.fn(),
		topics: { data: undefined as unknown },
		unfollowTopic: vi.fn(),
		session: {
			get isMember(): boolean {
				return s.get('isMember') as boolean;
			},
			set isMember(v: boolean) {
				s.set('isMember', v);
			},
			get user(): { shortname: string } | null {
				return s.get('user') as { shortname: string } | null;
			},
			set user(v: { shortname: string } | null) {
				s.set('user', v);
			}
		},
		toast
	};
});

vi.mock('$lib/forum/mutes', async (orig) => ({
	...(await orig<typeof import('$lib/forum/mutes')>()),
	fetchMutes: h.fetchMutes,
	saveMutes: h.saveMutes
}));
vi.mock('$lib/forum/followTopics', async (orig) => ({
	...(await orig<typeof import('$lib/forum/followTopics')>()),
	cachedTopicFollows: () => h.topics,
	unfollowTopic: h.unfollowTopic
}));
vi.mock('./session.svelte', () => ({ session: h.session }));
vi.mock('svelte-sonner', () => ({ toast: h.toast }));
vi.mock('svelte-i18n', async () => {
	const { readable } = await import('svelte/store');
	return { _: readable((k: string) => k) };
});

import { DmartError } from '$lib/dmart/client';
import { mutes } from './mutes.svelte';
import { watchDerived } from './watch.testkit.svelte';

const stored = (list: MuteList, exists = true): StoredMutes => ({ list, exists });
let n = 0;
/** A fresh member per test: the cache keeps each member's list. */
async function signIn(list: MuteList, exists = true): Promise<string> {
	const user = `m${++n}`;
	h.session.user = { shortname: user };
	h.fetchMutes.mockResolvedValue(stored(list, exists));
	await mutes.load(user);
	return user;
}
const deferred = () => {
	let resolve!: () => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
};

beforeEach(() => {
	vi.clearAllMocks();
	h.session.isMember = true;
	h.saveMutes.mockResolvedValue(undefined);
});

describe('mutes', () => {
	it('is unknown while the first read is on its way, then the stored list; none for visitors', async () => {
		const user = `m${++n}`;
		h.session.user = { shortname: user };
		let done!: (v: StoredMutes) => void;
		h.fetchMutes.mockReturnValueOnce(new Promise((res) => (done = res)));
		expect(mutes.list).toBeUndefined();
		expect(mutes.ignores('bob')).toBe(false);
		done(stored({ members: ['bob'], categories: ['quiet'] }));
		expect(await mutes.load(user)).toEqual({ members: ['bob'], categories: ['quiet'] });
		expect(mutes.ignores('bob')).toBe(true);
		expect(mutes.mutes('quiet')).toBe(true);

		h.session.isMember = false;
		expect(mutes.list).toEqual({ members: [], categories: [] });
	});

	it('shows a change at once, saves the whole list, then shows what dmart has', async () => {
		const user = await signIn({ members: ['bob'], categories: [] }, false);
		const save = deferred();
		h.saveMutes.mockReturnValueOnce(save.promise);
		const changes = vi.fn();
		const off = mutes.onChange(changes);
		const done = mutes.setIgnored('carol', true, 'Carol');
		expect(mutes.ignores('carol')).toBe(true);
		expect(changes).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => expect(h.saveMutes).toHaveBeenCalledTimes(1));
		expect(h.saveMutes).toHaveBeenCalledWith(
			user,
			{ members: ['bob', 'carol'], categories: [] },
			false
		);
		h.fetchMutes.mockResolvedValue(stored({ members: ['bob', 'carol'], categories: [] }));
		save.resolve();
		await done;
		off();
		expect(h.toast.success).toHaveBeenCalledWith('mutes.ignored');
		expect(mutes.ignores('carol')).toBe(true);
		expect(changes).toHaveBeenCalledTimes(2);
	});

	it('saves quick changes one after another, the later one with both and as an update', async () => {
		const user = await signIn({ members: [], categories: [] }, false);
		const first = deferred();
		h.saveMutes.mockReturnValueOnce(first.promise);
		const a = mutes.setIgnored('bob', true);
		const b = mutes.setMuted('quiet', true, 'Quiet');
		expect(mutes.list).toEqual({ members: ['bob'], categories: ['quiet'] });
		await vi.waitFor(() => expect(h.saveMutes).toHaveBeenCalledTimes(1));
		first.resolve();
		h.fetchMutes.mockResolvedValue(stored({ members: ['bob'], categories: ['quiet'] }));
		await Promise.all([a, b]);
		expect(h.saveMutes.mock.calls).toEqual([
			[user, { members: ['bob'], categories: [] }, false],
			[user, { members: ['bob'], categories: ['quiet'] }, true]
		]);
		expect(mutes.list).toEqual({ members: ['bob'], categories: ['quiet'] });
	});

	it('puts back what dmart has when a save fails', async () => {
		await signIn({ members: ['bob'], categories: [] });
		h.saveMutes.mockRejectedValueOnce(new Error('boom'));
		await mutes.setIgnored('bob', false);
		expect(h.toast.error).toHaveBeenCalledWith('mutes.save_failed', { description: 'boom' });
		expect(mutes.ignores('bob')).toBe(true);
		expect(mutes.refused).toBe(false);
	});

	it('says once that the forum needs an update when dmart refuses, then turns the controls off', async () => {
		await signIn({ members: [], categories: [] }, false);
		h.saveMutes.mockRejectedValue(new DmartError('no create access', 401, 'request', 401));
		await mutes.setMuted('quiet', true);
		expect(mutes.refused).toBe(true);
		expect(mutes.mutes('quiet')).toBe(false);
		expect(h.toast).toHaveBeenCalledTimes(1);
		expect(h.toast).toHaveBeenCalledWith('upgrade.needed', { description: 'upgrade.needed_hint' });
		await mutes.setIgnored('bob', true);
		expect(h.saveMutes).toHaveBeenCalledTimes(1);
		mutes.refused = false;
	});

	it('muting a category the member follows unfollows it, once the mute is saved', async () => {
		const user = await signIn({ members: [], categories: [] });
		h.saveMutes.mockResolvedValue(undefined);
		h.unfollowTopic.mockResolvedValue(undefined);
		h.topics.data = [{ key: 'fc_1', kind: 'category', target: 'loud', since: new Date() }];
		await mutes.setMuted('quiet', true);
		expect(h.unfollowTopic).not.toHaveBeenCalled();
		await mutes.setMuted('loud', true);
		expect(h.unfollowTopic).toHaveBeenCalledWith(user, 'category', 'loud');
		h.unfollowTopic.mockClear();
		await mutes.setMuted('loud', false);
		expect(h.unfollowTopic).not.toHaveBeenCalled();
		// a refused mute leaves the follow alone
		h.saveMutes.mockRejectedValue(new Error('down'));
		await mutes.setMuted('loud', true);
		expect(h.unfollowTopic).not.toHaveBeenCalled();
		h.topics.data = undefined;
	});

	it('never saves over the stored list when it could not be read', async () => {
		const user = `m${++n}`;
		h.session.user = { shortname: user };
		h.fetchMutes.mockRejectedValue(new Error('down'));
		expect(await mutes.load(user)).toEqual({ members: [], categories: [] });
		// the filters fall back to none, but a change reads again first, and gives up if it can't
		await mutes.setIgnored('bob', true);
		expect(h.saveMutes).not.toHaveBeenCalled();
		expect(h.toast.error).toHaveBeenCalledWith('mutes.save_failed', { description: 'down' });
		// once the read works, the change starts from what is stored
		h.fetchMutes.mockResolvedValue(stored({ members: ['carol'], categories: [] }));
		await mutes.setIgnored('bob', true);
		expect(h.saveMutes).toHaveBeenCalledWith(
			user,
			{ members: ['carol', 'bob'], categories: [] },
			true
		);
	});

	it('never ignores the member themselves, and skips a change that changes nothing', async () => {
		const user = await signIn({ members: ['bob'], categories: [] });
		await mutes.setIgnored(user, true);
		await mutes.setIgnored('bob', true);
		expect(h.saveMutes).not.toHaveBeenCalled();
	});

	it('a derived that is the first to ask gets the list once it is read (ListPage waits on it)', async () => {
		// a derived never depends on state created while it runs: the cache entry must not be
		// created by the reader itself, or the list would wait forever
		h.session.user = { shortname: `m${++n}` };
		let done!: (v: StoredMutes) => void;
		h.fetchMutes.mockReturnValueOnce(new Promise((res) => (done = res)));
		const w = watchDerived(() => mutes.list);
		try {
			w.flush();
			expect(w.seen).toEqual([undefined]);
			done(stored({ members: ['bob'], categories: [] }));
			await vi.waitFor(() => {
				w.flush();
				expect(w.seen.at(-1)).toEqual({ members: ['bob'], categories: [] });
			});
		} finally {
			w.stop();
		}
	});
});
