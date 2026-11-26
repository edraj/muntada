import { afterEach, describe, expect, it, vi } from 'vitest';
import { BELOW_TOO, crossWatch, observeCrossed } from './crossed';

/** An entry for a block of height 200 whose top is at `top` (the screen's top at 0). */
const at = (top: number, isIntersecting = top + 200 > 0) => ({
	isIntersecting,
	boundingClientRect: { bottom: top + 200, height: 200 },
	rootBounds: { top: 0 }
});
const hidden = {
	isIntersecting: false,
	boundingClientRect: { bottom: 0, height: 0 },
	rootBounds: { top: 0 }
};

describe('crossWatch', () => {
	it('passes a block that goes from below the screen to above it, never on it (a jump)', () => {
		const oncross = vi.fn();
		const w = crossWatch({ oncross });
		w.sight(at(3000)); // below the screen: inside the observer's root
		expect(oncross).not.toHaveBeenCalled();
		w.sight(at(-900)); // above it
		expect(oncross).toHaveBeenCalledTimes(1);
		w.sight(at(300));
		w.sight(at(-900));
		expect(oncross).toHaveBeenCalledTimes(1); // once
	});

	it('passes a block scrolled past through the screen', () => {
		const oncross = vi.fn();
		const w = crossWatch({ oncross });
		w.sight(at(300));
		w.sight(at(-250));
		expect(oncross).toHaveBeenCalledOnce();
	});

	it('does not pass a block first seen above the screen (it mounted there)', () => {
		const oncross = vi.fn();
		const w = crossWatch({ oncross });
		w.sight(at(-900));
		w.sight(at(-1200));
		expect(oncross).not.toHaveBeenCalled();
		// the reader scrolls up to it and down past it: now it passes
		w.sight(at(100));
		w.sight(at(-300));
		expect(oncross).toHaveBeenCalledOnce();
	});

	it('does not pass a block the page took above the screen itself (settling), until scrolled past again', () => {
		const oncross = vi.fn();
		let settling = true;
		const w = crossWatch({ oncross, settling: () => settling });
		w.sight(at(3000)); // below, before the page lands on a link further down
		w.sight(at(-900)); // the landing scroll took it above
		settling = false;
		w.sight(at(-1500));
		expect(oncross).not.toHaveBeenCalled();
		w.sight(at(200));
		w.sight(at(-400));
		expect(oncross).toHaveBeenCalledOnce();
	});

	it('takes a hidden block (a zero box) for nowhere', () => {
		const oncross = vi.fn();
		const w = crossWatch({ oncross });
		w.sight(hidden);
		w.sight(at(-900));
		expect(oncross).not.toHaveBeenCalled();
		w.sight(at(500));
		w.sight(hidden);
		expect(oncross).not.toHaveBeenCalled();
	});
});

describe('observeCrossed', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('observes the screen and everything below it, and stops once the block is passed', () => {
		const made: { cb: (e: unknown[]) => void; opts: IntersectionObserverInit; off: boolean }[] = [];
		vi.stubGlobal(
			'IntersectionObserver',
			class {
				me: (typeof made)[number];
				constructor(cb: (e: unknown[]) => void, opts: IntersectionObserverInit) {
					this.me = { cb, opts, off: false };
					made.push(this.me);
				}
				observe() {}
				disconnect() {
					this.me.off = true;
				}
			}
		);
		const oncross = vi.fn();
		const stop = observeCrossed(document.createElement('div'), oncross);
		expect(made).toHaveLength(1);
		expect(made[0].opts.rootMargin).toBe(BELOW_TOO);
		made[0].cb([at(2000)]);
		made[0].cb([at(-800)]);
		expect(oncross).toHaveBeenCalledOnce();
		expect(made[0].off).toBe(true);
		stop();
	});

	it('does nothing without IntersectionObserver', () => {
		vi.stubGlobal('IntersectionObserver', undefined);
		const oncross = vi.fn();
		observeCrossed(document.createElement('div'), oncross)();
		expect(oncross).not.toHaveBeenCalled();
	});
});
