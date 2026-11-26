import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inView } from './inView';

type Cb = (entries: Partial<IntersectionObserverEntry>[]) => void;

let instances: FakeIO[];
class FakeIO {
	cb: Cb;
	opts: IntersectionObserverInit | undefined;
	observe = vi.fn();
	disconnect = vi.fn();
	constructor(cb: Cb, opts?: IntersectionObserverInit) {
		this.cb = cb;
		this.opts = opts;
		instances.push(this);
	}
	fire(isIntersecting: boolean) {
		this.cb([{ isIntersecting }]);
	}
}

const el = {} as HTMLElement;

describe('inView', () => {
	beforeEach(() => {
		instances = [];
		vi.stubGlobal('IntersectionObserver', FakeIO);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('does not call onEnter before an intersecting entry', () => {
		const fn = vi.fn();
		inView(fn)(el);
		instances[0].fire(false);
		expect(fn).not.toHaveBeenCalled();
		expect(instances[0].observe).toHaveBeenCalledWith(el);
	});

	it('uses the default and custom rootMargin', () => {
		inView(vi.fn())(el);
		inView(vi.fn(), '50% 0px')(el);
		expect(instances[0].opts?.rootMargin).toBe('100% 0px');
		expect(instances[1].opts?.rootMargin).toBe('50% 0px');
	});

	it('calls onEnter once and disconnects', () => {
		const fn = vi.fn();
		inView(fn)(el);
		instances[0].fire(true);
		instances[0].fire(true);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(instances[0].disconnect).toHaveBeenCalled();
	});

	it('disconnects on cleanup', () => {
		const cleanup = inView(vi.fn())(el) as () => void;
		cleanup();
		expect(instances[0].disconnect).toHaveBeenCalled();
	});

	it('calls onEnter at once without IntersectionObserver', () => {
		vi.stubGlobal('IntersectionObserver', undefined);
		const fn = vi.fn();
		inView(fn)(el);
		expect(fn).toHaveBeenCalledTimes(1);
	});
});
