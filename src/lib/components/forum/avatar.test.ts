import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Profile } from '$lib/model/types';

vi.mock('$lib/forum/profiles', () => ({
	avatarUrl: (p: Profile) => (p.avatar ? `http://d/avatar/${p.shortname}` : null),
	cachedProfile: () => null
}));

import Avatar from './Avatar.svelte';

const profile = (over: Partial<Profile> = {}) =>
	({ shortname: 'alice', displayname: 'Alice Doe', avatar: 'av1', ...over }) as Profile;

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
const render = (props: Record<string, unknown>) => {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(Avatar, { target, props: props as never });
	flushSync();
};

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('Avatar', () => {
	it('draws a native lazy, async-decoding img with its size and alt, over the initials', () => {
		render({ user: 'alice', profile: profile(), size: 'lg' });
		const img = target.querySelector('img')!;
		expect(img.getAttribute('loading')).toBe('lazy');
		expect(img.getAttribute('decoding')).toBe('async');
		expect(img.getAttribute('src')).toBe('http://d/avatar/alice');
		expect(img.getAttribute('width')).toBe('40');
		expect(img.getAttribute('height')).toBe('40');
		expect(img.className).toContain('rounded-full');
		expect(target.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('AD');
		img.dispatchEvent(new Event('load'));
		flushSync();
		expect(img.getAttribute('alt')).toBe('Alice Doe');
	});

	it.each([
		['sm', 'size-6', '24'],
		['default', 'size-8', '32'],
		['lg', 'size-10', '40'],
		['xl', 'size-20', '80']
	] as const)('keeps the %s root size class %s and an img of %s px', (size, cls, px) => {
		render({ user: 'alice', profile: profile(), size, class: undefined });
		expect(target.querySelector('[data-slot="avatar"]')!.className).toContain(cls);
		expect(target.querySelector('img')!.getAttribute('width')).toBe(px);
	});

	it('names the person once: by the initials while the image loads, then by the image', () => {
		render({ user: 'alice', profile: profile() });
		const named = () =>
			[...target.querySelectorAll('[aria-label], img')].filter(
				(el) => (el.getAttribute('aria-label') ?? el.getAttribute('alt')) === 'Alice Doe'
			).length;
		expect(named()).toBe(1);
		target.querySelector('img')!.dispatchEvent(new Event('load'));
		flushSync();
		expect(named()).toBe(1);
	});

	it('keeps the initials while loading and hides them once the image has loaded', () => {
		render({ user: 'alice', profile: profile() });
		expect(target.querySelector('[data-slot="avatar-fallback"]')).not.toBeNull();
		target.querySelector('img')!.dispatchEvent(new Event('load'));
		flushSync();
		expect(target.querySelector('[data-slot="avatar-fallback"]')).toBeNull();
	});

	it('hides the img and keeps the initials when it fails to load', () => {
		render({ user: 'alice', profile: profile() });
		target.querySelector('img')!.dispatchEvent(new Event('error'));
		flushSync();
		expect(target.querySelector('img')).toBeNull();
		expect(target.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('AD');
	});

	it('renders only initials when there is no avatar', () => {
		render({ user: 'bob', profile: profile({ shortname: 'bob', displayname: '', avatar: null }) });
		expect(target.querySelector('img')).toBeNull();
		expect(target.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('B');
	});

	it('passes a caller class to the root', () => {
		render({ user: 'alice', profile: profile(), class: 'size-11' });
		expect(target.querySelector('[data-slot="avatar"]')!.className).toContain('size-11');
	});
});
