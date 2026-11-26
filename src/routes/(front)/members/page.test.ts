// The members page's three readers: a visitor is asked to sign in, a signed-in account that is
// not a member of the forum is told so (as on the other members-only pages) and reads nothing,
// and a member gets the directory.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';

const h = vi.hoisted(() => ({
	user: null as { shortname: string } | null,
	member: false,
	membersPage: vi.fn()
}));

vi.mock('$app/state', () => ({ page: { url: new URL('http://forum.test/members') } }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/state/session.svelte', () => ({
	session: {
		get user() {
			return h.user;
		},
		get isMember() {
			return h.member;
		},
		access: { scopes: ['/c/pub'] }
	}
}));
vi.mock('$lib/state/forum.svelte', () => ({
	forum: { settings: { features: {} }, category: () => undefined }
}));
vi.mock('$lib/forum/members', async (actual) => ({
	...(await actual<typeof import('$lib/forum/members')>()),
	membersPage: h.membersPage
}));
vi.mock('$lib/forum/badges/public', () => ({ primeBadges: vi.fn(), cachedBadges: vi.fn() }));
vi.mock('$lib/forum/postCounts', () => ({
	primePostCounts: vi.fn(),
	cachedPostCount: () => undefined
}));
vi.mock('$lib/components/forum/MemberTags.svelte', () => ({ default: () => {} }));
vi.mock('$lib/components/forum/Avatar.svelte', () => ({ default: () => {} }));

import { setupI18n } from '$lib/i18n';
import { invalidateAll } from '$lib/state/cache.svelte';
import Page from './+page.svelte';

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
async function render() {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(Page, { target });
	flushSync();
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	flushSync();
}

beforeAll(async () => {
	await setupI18n('en');
});
beforeEach(() => {
	invalidateAll();
	h.membersPage.mockReset();
	h.membersPage.mockResolvedValue({
		rows: [
			{
				user: 'bob',
				profile: { shortname: 'bob', displayname: 'Bob', avatar: null },
				joined: new Date(2026, 10, 2)
			}
		],
		total: 1
	});
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('/members', () => {
	it('asks a visitor to sign in, and reads nothing', async () => {
		h.user = null;
		h.member = false;
		await render();
		expect(target.textContent).toContain('Sign in to see the members');
		expect(target.querySelector('a[href^="/login"]')).not.toBeNull();
		expect(h.membersPage).not.toHaveBeenCalled();
	});

	it('tells a signed-in account that is not a member so, and reads nothing', async () => {
		h.user = { shortname: 'outsider' };
		h.member = false;
		await render();
		expect(target.textContent).toContain('This list is for forum members');
		expect(target.textContent).toContain('Your account is not a member of this forum.');
		expect(target.textContent).not.toContain('No members yet');
		expect(target.querySelector('input[type="search"]')).toBeNull();
		expect(h.membersPage).not.toHaveBeenCalled();
	});

	it('lists the members for a member', async () => {
		h.user = { shortname: 'carol' };
		h.member = true;
		await render();
		expect(h.membersPage).toHaveBeenCalled();
		expect(target.querySelector('[data-testid="member-row"]')?.textContent).toContain('Bob');
	});
});
