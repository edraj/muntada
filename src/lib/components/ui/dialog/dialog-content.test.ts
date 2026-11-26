// The shared dialog's close button: at the end of the line (the left in Arabic), its label in
// the forum's language, and the header kept clear of it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { setupI18n } from '$lib/i18n';
import Fixture from './dialog-content.fixture.svelte';

let comp: ReturnType<typeof mount> | null = null;
function render(props: Record<string, unknown> = {}) {
	const target = document.createElement('div');
	document.body.append(target);
	comp = mount(Fixture, { target, props });
	flushSync();
}

beforeAll(async () => {
	await setupI18n('ar');
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	document.body.innerHTML = '';
});

describe('the dialog’s close button', () => {
	it('sits at the end, says "close" in the forum’s language, and the header keeps clear of it', () => {
		render();
		const content = document.querySelector('[data-slot="dialog-content"]')!;
		const label = content.querySelector('button .sr-only')!;
		expect(label.textContent).toBe('إغلاق');
		const button = label.closest('button')!;
		expect(button.className).toMatch(/(^|\s)end-2(\s|$)/);
		expect(button.className).not.toMatch(/right-2/);
		expect(content.className).toContain('[&_[data-slot=dialog-header]]:pe-8');
	});

	it('without it, the header takes the whole line', () => {
		render({ showCloseButton: false });
		const content = document.querySelector('[data-slot="dialog-content"]')!;
		expect(content.querySelector('button')).toBeNull();
		expect(content.className).not.toContain('pe-8');
	});
});
