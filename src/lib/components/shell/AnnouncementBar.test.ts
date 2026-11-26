// The announcement bar shows its text from its first render (plain, before the markdown renderer
// has loaded), so it never draws empty and then grows.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		settings: {
			announcement: {
				on: true,
				text: 'Maintenance **tonight**: see [status](https://s.example)',
				tone: 'info',
				audience: 'everyone',
				ends_at: null
			}
		}
	}
}));
vi.mock('$lib/state/session.svelte', () => ({ session: { user: null, isMember: false } }));

import { setupI18n } from '$lib/i18n';
import AnnouncementBar from './AnnouncementBar.svelte';

beforeAll(async () => {
	await setupI18n('en');
	// jsdom has none; the bar only measures itself with it
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
});

let comp: ReturnType<typeof mount> | null = null;
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	document.body.innerHTML = '';
	try {
		localStorage.clear();
	} catch {
		// no storage
	}
});

describe('AnnouncementBar', () => {
	it('shows the text at once, then the rendered marks', async () => {
		const target = document.createElement('div');
		document.body.append(target);
		comp = mount(AnnouncementBar, { target });
		flushSync();
		const text = () => target.querySelector('[data-testid="announcement-bar"] p');
		// the first render, before the renderer's module has loaded
		expect(text()?.textContent?.trim()).toBe('Maintenance tonight: see status');
		await vi.waitFor(() => expect(text()?.querySelector('strong')?.textContent).toBe('tonight'));
		expect(text()?.textContent?.trim()).toBe('Maintenance tonight: see status');
	});
});
