import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import { renderMarkdown } from '$lib/markdown';
import { revealSpoiler } from '$lib/spoilers';
import {
	keyStep,
	markPictures,
	opensPicture,
	pictureAt,
	picturesIn,
	stepIndex,
	swipeStep,
	SWIPE_MIN,
	toPicture
} from './pictures';

/** A post body as PostBody draws it: the rendered text in a div, its pictures marked. */
function body(md: string): HTMLElement {
	const div = document.createElement('div');
	div.innerHTML = renderMarkdown(md);
	document.body.append(div);
	markPictures(div, 'Picture');
	return div;
}

afterEach(() => {
	document.body.replaceChildren();
});

describe('markPictures', () => {
	it('makes each picture a button named by its alt text, or "Picture" without one', () => {
		const root = body('![A cat](/a.png) ![](/b.png)\n\n<img src="/c.png">');
		const imgs = Array.from(root.querySelectorAll('img'));
		expect(imgs).toHaveLength(3);
		for (const img of imgs) {
			expect(img.getAttribute('role')).toBe('button');
			expect(img.getAttribute('tabindex')).toBe('0');
			expect(img.getAttribute('aria-haspopup')).toBe('dialog');
			expect(img.hasAttribute('data-picture')).toBe(true);
		}
		expect(imgs[0].hasAttribute('aria-label')).toBe(false);
		expect(imgs[1].getAttribute('aria-label')).toBe('Picture');
		expect(imgs[2].getAttribute('aria-label')).toBe('Picture');
	});

	it('leaves a picture inside a link as the link (and an author-written marker is dropped)', () => {
		const root = body(
			'[![Linked](/a.png)](https://example.com/x)\n\n<a href="/t/x"><img src="/b.png" data-picture></a>'
		);
		for (const img of Array.from(root.querySelectorAll('img'))) {
			expect(img.hasAttribute('data-picture')).toBe(false);
			expect(img.hasAttribute('role')).toBe(false);
			expect(img.closest('a')?.getAttribute('href')).toBeTruthy();
		}
		expect(picturesIn(root)).toEqual([]);
	});

	it('names a picture by its alt text over an author-written label', () => {
		const root = body('<img src="/a.png" alt="Shown" aria-label="Other" aria-labelledby="x">');
		const img = root.querySelector('img')!;
		expect(img.hasAttribute('aria-label')).toBe(false);
		expect(img.hasAttribute('aria-labelledby')).toBe(false);
	});

	it('keeps the renderer handling of blocked pictures: they stay links, never pictures', () => {
		const root = body('![Far](https://elsewhere.test/x.png) ![Near](/n.png)');
		expect(root.querySelector('a[href="https://elsewhere.test/x.png"]')?.textContent).toBe('Far');
		expect(picturesIn(root).map((i) => i.getAttribute('alt'))).toEqual(['Near']);
	});
});

describe('picturesIn', () => {
	it('lists the pictures in reading order, without those a spoiler still covers', () => {
		const root = body('![1](/1.png)\n\n||![2](/2.png)||\n\n![3](/3.png)');
		expect(picturesIn(root).map((i) => i.getAttribute('alt'))).toEqual(['1', '3']);
		revealSpoiler(root.querySelector('span[data-spoiler]') as HTMLElement);
		expect(picturesIn(root).map((i) => i.getAttribute('alt'))).toEqual(['1', '2', '3']);
	});
});

describe('pictureAt', () => {
	it('is the picture an event happened on, when the viewer may open it', () => {
		const root = body('![1](/1.png) ||![2](/2.png)|| [![3](/3.png)](/t/x) text');
		const [one, two, three] = Array.from(root.querySelectorAll('img'));
		expect(pictureAt(one, root)).toBe(one);
		expect(pictureAt(two, root)).toBe(null); // under a covered spoiler
		expect(pictureAt(three, root)).toBe(null); // the link's
		expect(pictureAt(root.querySelector('p'), root)).toBe(null);
		expect(pictureAt(one, document.createElement('div'))).toBe(null);
		expect(pictureAt(null, root)).toBe(null);
	});
});

describe('toPicture', () => {
	it('takes the address the post loads, the srcset and the trimmed alt text', () => {
		const root = body('<img src="/a.png" srcset="/a.png 1x, /a2.png 2x" alt="  A cat ">');
		const p = toPicture(root.querySelector('img')!);
		expect(p.src).toBe(new URL('/a.png', location.href).href);
		expect(p.srcset).toBe('/a.png 1x, /a2.png 2x');
		expect(p.alt).toBe('A cat');
	});
});

describe('opensPicture', () => {
	const key = (k: string, over: Partial<KeyboardEvent> = {}) =>
		opensPicture({
			key: k,
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			isComposing: false,
			...over
		});
	it('is Enter or Space alone', () => {
		expect(key('Enter')).toBe(true);
		expect(key(' ')).toBe(true);
		expect(key('a')).toBe(false);
		expect(key('Enter', { ctrlKey: true })).toBe(false);
		expect(key('Enter', { isComposing: true })).toBe(false);
	});
});

describe('stepIndex', () => {
	it('steps round the ends', () => {
		expect(stepIndex(0, 1, 3)).toBe(1);
		expect(stepIndex(2, 1, 3)).toBe(0);
		expect(stepIndex(0, -1, 3)).toBe(2);
		expect(stepIndex(0, 1, 1)).toBe(0);
		expect(stepIndex(0, 1, 0)).toBe(0);
	});
});

describe('keyStep', () => {
	it('takes → as next in English and ← as next in Arabic', () => {
		expect(keyStep('ArrowRight', 'ltr')).toBe(1);
		expect(keyStep('ArrowLeft', 'ltr')).toBe(-1);
		expect(keyStep('ArrowLeft', 'rtl')).toBe(1);
		expect(keyStep('ArrowRight', 'rtl')).toBe(-1);
		expect(keyStep('ArrowUp', 'ltr')).toBe(0);
		expect(keyStep('Enter', 'rtl')).toBe(0);
	});
});

describe('swipeStep', () => {
	it('pulls the next picture in from the end of the line', () => {
		expect(swipeStep(-80, 5, 'ltr')).toBe(1);
		expect(swipeStep(80, 5, 'ltr')).toBe(-1);
		expect(swipeStep(80, 5, 'rtl')).toBe(1);
		expect(swipeStep(-80, 5, 'rtl')).toBe(-1);
	});
	it('ignores a tap and a mostly vertical move', () => {
		expect(swipeStep(SWIPE_MIN - 1, 0, 'ltr')).toBe(0);
		expect(swipeStep(-60, 80, 'ltr')).toBe(0);
	});
});
