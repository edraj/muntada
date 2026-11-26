// The duplicate banner shows a thread's mark only once the forum has duplicate questions (its
// marker), read the first time on this very page.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';

const h = vi.hoisted(() => ({ marker: null as unknown }));
vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	getEntry: vi.fn(async () => {
		await new Promise((r) => setTimeout(r, 5));
		return h.marker;
	})
}));

import { setupI18n } from '$lib/i18n';
import type { Thread } from '$lib/model/types';
import DuplicateBanner from './DuplicateBanner.svelte';

const thread = {
	ref: { subpath: '/c/pub/general', shortname: 'd1' },
	shortname: 'd1',
	category: 'general',
	tier: 'pub',
	body: {
		title: 'Repeat',
		deleted: false,
		locked: true,
		duplicate_of: { category: 'general', shortname: 'o1', title: 'The original' }
	}
} as unknown as Thread;

let comp: ReturnType<typeof mount> | null = null;
const banner = () => document.querySelector('[data-testid="duplicate-banner"]');

beforeAll(async () => {
	await setupI18n('en');
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	document.body.innerHTML = '';
});

async function render() {
	const target = document.createElement('div');
	document.body.append(target);
	comp = mount(DuplicateBanner, { target, props: { thread } });
	flushSync();
	await new Promise((r) => setTimeout(r, 30));
	await tick();
	flushSync();
}

describe('the duplicate banner', () => {
	it('shows once the marker is read, the first read made on this page', async () => {
		h.marker = { shortname: 'duplicates_ready' };
		await render();
		expect(banner()?.textContent).toContain('The original');
	});
});
