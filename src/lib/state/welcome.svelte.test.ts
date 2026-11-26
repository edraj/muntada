import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { markWelcome, welcomeRecord } from './welcome.svelte';

describe('the welcome record in this browser', () => {
	let stop: (() => void) | null = null;

	beforeEach(() => localStorage.clear());
	afterEach(() => {
		stop?.();
		stop = null;
		vi.restoreAllMocks();
	});

	/** `user`'s record as a $derived reads it: each value it took. */
	function watch(user: string) {
		const seen: unknown[] = [];
		stop = $effect.root(() => {
			const r = $derived(welcomeRecord(user));
			$effect(() => {
				seen.push(r);
			});
		});
		flushSync();
		return seen;
	}

	it('keeps marks per account, in one JSON entry each', () => {
		markWelcome('alice', { rules: true });
		markWelcome('alice', { hidden: true });
		markWelcome('bob', { done: true });
		expect(JSON.parse(localStorage.getItem('montada.welcome.alice')!)).toEqual({
			rules: true,
			hidden: true
		});
		expect(welcomeRecord('alice')).toEqual({ rules: true, hidden: true });
		expect(welcomeRecord('bob')).toEqual({ done: true });
		expect(welcomeRecord('carol')).toEqual({});
	});

	it('shows a mark at once, made here or in another tab', () => {
		const seen = watch('alice');
		expect(seen).toEqual([{}]);
		markWelcome('alice', { rules: true });
		flushSync();
		expect(seen.at(-1)).toEqual({ rules: true });
		// another tab of this browser
		localStorage.setItem('montada.welcome.alice', JSON.stringify({ rules: true, posted: true }));
		window.dispatchEvent(new StorageEvent('storage', { key: 'montada.welcome.alice' }));
		flushSync();
		expect(seen.at(-1)).toEqual({ rules: true, posted: true });
	});

	it('writes nothing when the record holds the marks already', () => {
		markWelcome('alice', { rules: true });
		const set = vi.spyOn(Storage.prototype, 'setItem');
		markWelcome('alice', { rules: true });
		expect(set).not.toHaveBeenCalled();
	});

	it('keeps a mark for this page when storage refuses it', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('quota');
		});
		const seen = watch('dana');
		markWelcome('dana', { hidden: true });
		flushSync();
		expect(seen.at(-1)).toEqual({ hidden: true });
		expect(welcomeRecord('dana')).toEqual({ hidden: true });
	});
});
