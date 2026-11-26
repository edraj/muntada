import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	PostActions: function PostActions() {},
	ReplyComposer: function ReplyComposer() {},
	ModMenu: function ModMenu() {}
}));

vi.mock('./PostActions.svelte', () => ({ default: h.PostActions }));
vi.mock('./ReplyComposer.svelte', () => ({ default: h.ReplyComposer }));
vi.mock('$lib/components/moderation/ModMenu.svelte', () => ({ default: h.ModMenu }));

import { loadPartsFor, memberParts, memberPartsWith } from './memberParts.svelte';

type Who = Parameters<typeof loadPartsFor>[0];
const visitor: Who = { user: null, access: { moderatesAny: false } };
const member: Who = { user: { shortname: 'alice' }, access: { moderatesAny: false } };
const moderator: Who = { user: { shortname: 'bob' }, access: { moderatesAny: true } };

/** A loader whose import the test settles by hand. */
function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const fn = vi.fn(
		() =>
			new Promise<T>((res, rej) => {
				resolve = res;
				reject = rej;
			})
	);
	return {
		fn,
		resolve: (v: T) => resolve(v),
		reject: (e: unknown) => reject(e)
	};
}

function fakes() {
	const PostActions = deferred<{ default: unknown }>();
	const ReplyComposer = deferred<{ default: unknown }>();
	const ModMenu = deferred<{ default: unknown }>();
	const set = memberPartsWith({
		PostActions: PostActions.fn,
		ReplyComposer: ReplyComposer.fn,
		ModMenu: ModMenu.fn
	} as never);
	return { set, PostActions, ReplyComposer, ModMenu };
}

describe('memberParts', () => {
	it('loads nothing for a visitor', () => {
		const { set, PostActions, ReplyComposer, ModMenu } = fakes();
		set.loadPartsFor(visitor);
		expect(PostActions.fn).not.toHaveBeenCalled();
		expect(ReplyComposer.fn).not.toHaveBeenCalled();
		expect(ModMenu.fn).not.toHaveBeenCalled();
		expect(set.parts.PostActions).toBeNull();
		expect(set.parts.ReplyComposer).toBeNull();
		expect(set.parts.ModMenu).toBeNull();
	});

	it('loads the post actions and the reply box once someone is signed in, and ModMenu only for a moderator', async () => {
		const { set, PostActions, ReplyComposer, ModMenu } = fakes();
		set.loadPartsFor(member);
		expect(PostActions.fn).toHaveBeenCalledTimes(1);
		expect(ReplyComposer.fn).toHaveBeenCalledTimes(1);
		expect(ModMenu.fn).not.toHaveBeenCalled();
		expect(set.parts.PostActions).toBeNull(); // not until the code is in

		PostActions.resolve({ default: h.PostActions });
		ReplyComposer.resolve({ default: h.ReplyComposer });
		await vi.waitFor(() => expect(set.parts.ReplyComposer).toBe(h.ReplyComposer));
		expect(set.parts.PostActions).toBe(h.PostActions);
		expect(set.parts.ModMenu).toBeNull();

		set.loadPartsFor(moderator);
		expect(ModMenu.fn).toHaveBeenCalledTimes(1);
		ModMenu.resolve({ default: h.ModMenu });
		await vi.waitFor(() => expect(set.parts.ModMenu).toBe(h.ModMenu));
	});

	it('imports each part once, however often it is asked for', async () => {
		const { set, PostActions, ReplyComposer } = fakes();
		set.loadPartsFor(member);
		set.loadPartsFor(member); // asked again while loading
		expect(PostActions.fn).toHaveBeenCalledTimes(1);
		PostActions.resolve({ default: h.PostActions });
		ReplyComposer.resolve({ default: h.ReplyComposer });
		await vi.waitFor(() => expect(set.parts.PostActions).toBe(h.PostActions));
		set.loadPartsFor(moderator); // and once loaded
		expect(PostActions.fn).toHaveBeenCalledTimes(1);
		expect(ReplyComposer.fn).toHaveBeenCalledTimes(1);
	});

	it('tries a failed part again on the next ask, and the other part does not wait for it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { set, PostActions, ReplyComposer } = fakes();
		set.loadPartsFor(member);
		PostActions.reject(new Error('offline'));
		ReplyComposer.resolve({ default: h.ReplyComposer });
		await vi.waitFor(() => expect(set.parts.ReplyComposer).toBe(h.ReplyComposer));
		await vi.waitFor(() => expect(warn).toHaveBeenCalled());
		expect(set.parts.PostActions).toBeNull();

		set.loadPartsFor(member);
		expect(PostActions.fn).toHaveBeenCalledTimes(2);
		expect(ReplyComposer.fn).toHaveBeenCalledTimes(1);
		PostActions.resolve({ default: h.PostActions });
		await vi.waitFor(() => expect(set.parts.PostActions).toBe(h.PostActions));
		warn.mockRestore();
	});

	it('reports a failed part, and retry() imports it again and clears it once in', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { set, PostActions, ReplyComposer } = fakes();
		set.loadPartsFor(member);
		ReplyComposer.reject(new Error('offline'));
		PostActions.resolve({ default: h.PostActions });
		await vi.waitFor(() => expect(set.parts.failed).toEqual(['ReplyComposer']));
		// the layout asks again on each navigation: that is no retry of the person's
		set.loadPartsFor(member);
		ReplyComposer.reject(new Error('offline'));
		await vi.waitFor(() => expect(ReplyComposer.fn).toHaveBeenCalledTimes(2));
		expect(set.parts.retries).toBe(0);

		set.retry();
		expect(set.parts.retries).toBe(1);
		expect(ReplyComposer.fn).toHaveBeenCalledTimes(3);
		expect(PostActions.fn).toHaveBeenCalledTimes(1);
		ReplyComposer.resolve({ default: h.ReplyComposer });
		await vi.waitFor(() => expect(set.parts.ReplyComposer).toBe(h.ReplyComposer));
		expect(set.parts.failed).toEqual([]);
		warn.mockRestore();
	});

	it('the shared set imports the real components', async () => {
		expect(memberParts.PostActions).toBeNull();
		loadPartsFor(moderator);
		await vi.waitFor(() => expect(memberParts.ModMenu).toBe(h.ModMenu));
		expect(memberParts.PostActions).toBe(h.PostActions);
		expect(memberParts.ReplyComposer).toBe(h.ReplyComposer);
	});
});
