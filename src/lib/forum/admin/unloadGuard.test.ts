import { afterEach, describe, expect, it } from 'vitest';
import { holdUnload, releaseUnload } from './unloadGuard';

const leave = () => {
	const e = new Event('beforeunload', { cancelable: true });
	window.dispatchEvent(e);
	return e.defaultPrevented;
};

afterEach(() => {
	releaseUnload('a');
	releaseUnload('b');
});

describe('unload guard (review C-I5, C-M8)', () => {
	it('asks before leaving while anything holds it, and not after', () => {
		expect(leave()).toBe(false);
		holdUnload('a');
		expect(leave()).toBe(true);
		holdUnload('b');
		releaseUnload('a');
		expect(leave()).toBe(true);
		releaseUnload('b');
		expect(leave()).toBe(false);
	});

	it('holding twice under one id needs one release', () => {
		holdUnload('a');
		holdUnload('a');
		releaseUnload('a');
		expect(leave()).toBe(false);
	});
});
