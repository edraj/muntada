// MemberRank: a member's rank beside their name once their points and their profile are in;
// nothing for a deleted account (its profile marked deleted, given or read), nor while the
// profile is still unread, so a deleted member's rank never flashes.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Profile } from '$lib/model/types';

const profiles = vi.hoisted(
	() => new Map<string, { data: unknown; error: Error | null; loading: boolean }>()
);

vi.mock('$lib/config', () => ({ getConfig: () => ({ dmartUrl: 'http://d', space: 'montada' }) }));
vi.mock('$lib/forum/profiles', () => ({
	cachedProfile: (user: string) =>
		profiles.get(user) ?? { data: undefined, error: null, loading: true }
}));
vi.mock('$lib/forum/ranks', () => ({ cachedPoints: () => 12 }));
vi.mock('$lib/state/forum.svelte', async () => {
	const { defaultLadder } = await import('$lib/model/ranks');
	return { forum: { settings: { ranks: { on: true, ladder: defaultLadder() } } } };
});

import { setupI18n } from '$lib/i18n';
import MemberRank from './MemberRank.svelte';

const profile = (over: Partial<Profile> = {}) =>
	({ shortname: 'ann', displayname: 'Ann', ...over }) as Profile;

let target: HTMLElement | undefined;
let comp: ReturnType<typeof mount> | null = null;
function clear(): void {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
}
/** Draws MemberRank (in place of the last one): its text, or null when it shows nothing. */
function rank(props: Record<string, unknown>): string | null {
	clear();
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(MemberRank, { target, props: props as never });
	flushSync();
	return target.querySelector('[data-testid="member-rank"]')?.textContent?.trim() ?? null;
}

beforeAll(async () => {
	await setupI18n('en');
});

afterEach(() => {
	clear();
	profiles.clear();
});

describe('MemberRank', () => {
	it('shows a live member’s rank, from the profile given or the one read', () => {
		expect(rank({ user: 'ann', profile: profile() })).toContain('Member');
		profiles.set('ann', { data: profile(), error: null, loading: false });
		expect(rank({ user: 'ann' })).toContain('Member');
	});

	it('shows nothing for a deleted account, given or read', () => {
		expect(rank({ user: 'ann', profile: profile({ deleted: true }) })).toBeNull();
		profiles.set('ann', { data: profile({ deleted: true }), error: null, loading: false });
		expect(rank({ user: 'ann' })).toBeNull();
	});

	it('waits for the profile; a member with none, or whose profile failed to load, is ranked', () => {
		expect(rank({ user: 'ann' })).toBeNull();
		profiles.set('ann', { data: null, error: null, loading: false });
		expect(rank({ user: 'ann' })).toContain('Member');
		profiles.set('ann', { data: undefined, error: new Error('down'), loading: false });
		expect(rank({ user: 'ann' })).toContain('Member');
	});
});
