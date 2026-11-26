import { describe, expect, it, vi } from 'vitest';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));

import { showPostedReply, unsentChanges } from './ReplyComposer.svelte';

const thread = { category: 'أسئلة', shortname: 'ab12' } as Thread;

// B-I4: in a thread with 20+ replies a new reply lands on a page that is not loaded. Going to its
// anchor reuses the thread page's jump: locate its page, load it, scroll to it, highlight it.
describe('ReplyComposer: after posting', () => {
	it('goes to the new reply’s anchor on the thread page, in place', async () => {
		await showPostedReply(thread, 'رد_1');
		expect(h.goto).toHaveBeenCalledTimes(1);
		expect(h.goto).toHaveBeenCalledWith(
			`/t/${encodeURIComponent('أسئلة')}/ab12#${encodeURIComponent('رد_1')}`,
			{ replaceState: true, noScroll: true, keepFocus: true }
		);
	});
});

// The text is kept as a draft either way; leaving asks only about text this visit wrote.
describe('ReplyComposer: leaving with unsent text', () => {
	it('asks when the box holds text written this visit', () => {
		expect(unsentChanges('Hello', null)).toBe(true);
		expect(unsentChanges('Restored, then more', 'Restored')).toBe(true);
	});
	it('does not ask for an empty box or a restored draft left as it was', () => {
		expect(unsentChanges('', null)).toBe(false);
		expect(unsentChanges('  \n', null)).toBe(false);
		expect(unsentChanges('Restored', 'Restored')).toBe(false);
		expect(unsentChanges('', 'Restored')).toBe(false);
	});
});
