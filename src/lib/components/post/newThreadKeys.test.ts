import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import { submitChord } from './NewThreadForm.svelte';

const ev = (o: Partial<Parameters<typeof submitChord>[0]> = {}) => ({
	key: 'Enter',
	ctrlKey: false,
	metaKey: false,
	defaultPrevented: false,
	isComposing: false,
	...o
});

describe('submitChord', () => {
	it('is false for a plain Enter or another key', () => {
		expect(submitChord(ev())).toBe(false);
		expect(submitChord(ev({ key: 'a', ctrlKey: true }))).toBe(false);
	});
	it('is true for Ctrl+Enter and Cmd+Enter', () => {
		expect(submitChord(ev({ ctrlKey: true }))).toBe(true);
		expect(submitChord(ev({ metaKey: true }))).toBe(true);
	});
	it('is false when the event was already handled (the Editor posted it)', () => {
		expect(submitChord(ev({ ctrlKey: true, defaultPrevented: true }))).toBe(false);
	});
	it('is false while an IME composition is active', () => {
		expect(submitChord(ev({ ctrlKey: true, isComposing: true }))).toBe(false);
	});
});
