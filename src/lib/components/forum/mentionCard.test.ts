import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hoverIntent, mentionAt, placeCard } from './mentionCard';

describe('placeCard', () => {
	const viewport = { width: 1000, height: 800 };
	const card = { width: 300, height: 160 };
	const link = { top: 100, bottom: 120, left: 200, right: 260 };

	it('opens below the link, its start edge on the link’s start edge (LTR)', () => {
		expect(placeCard(link, card, viewport, false)).toEqual({ top: 126, left: 200 });
	});

	it('aligns the end edges in RTL', () => {
		const rtlLink = { top: 100, bottom: 120, left: 600, right: 660 };
		expect(placeCard(rtlLink, card, viewport, true)).toEqual({ top: 126, left: 660 - 300 });
	});

	it('flips above the link when there is no room below', () => {
		const low = { top: 700, bottom: 720, left: 200, right: 260 };
		expect(placeCard(low, card, viewport, false)).toEqual({ top: 700 - 6 - 160, left: 200 });
	});

	it('stays inside the viewport, 8px from each edge', () => {
		const nearEnd = { top: 100, bottom: 120, left: 900, right: 960 };
		expect(placeCard(nearEnd, card, viewport, false).left).toBe(1000 - 8 - 300);
		const nearStartRtl = { top: 100, bottom: 120, left: 10, right: 70 };
		expect(placeCard(nearStartRtl, card, viewport, true).left).toBe(8);
		// a card taller than both sides keeps its top on screen
		const tall = { width: 300, height: 900 };
		expect(placeCard(link, tall, viewport, false).top).toBe(8);
	});

	it('never pushes a card wider than the viewport off its start edge', () => {
		const wide = { width: 1200, height: 100 };
		expect(placeCard(link, wide, viewport, false).left).toBe(8);
	});
});

describe('hoverIntent', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	function setup() {
		const onOpen = vi.fn<(t: string) => void>();
		const onClose = vi.fn<() => void>();
		const intent = hoverIntent<string>({ openDelay: 1000, grace: 150, onOpen, onClose });
		return { intent, onOpen, onClose };
	}

	it('opens only after the delay', () => {
		const { intent, onOpen } = setup();
		intent.enter('bob');
		vi.advanceTimersByTime(999);
		expect(onOpen).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(onOpen).toHaveBeenCalledExactlyOnceWith('bob');
	});

	it('leaving before the delay cancels it', () => {
		const { intent, onOpen, onClose } = setup();
		intent.enter('bob');
		vi.advanceTimersByTime(600);
		intent.leave();
		vi.advanceTimersByTime(2000);
		expect(onOpen).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('closes after a grace period, unless the pointer reaches the card', () => {
		const { intent, onClose } = setup();
		intent.enter('bob');
		vi.advanceTimersByTime(1000);
		intent.leave();
		vi.advanceTimersByTime(100);
		intent.hold(); // into the card
		vi.advanceTimersByTime(1000);
		expect(onClose).not.toHaveBeenCalled();
		intent.leave(); // out of the card
		vi.advanceTimersByTime(150);
		expect(onClose).toHaveBeenCalledOnce();
		expect(intent.isOpen()).toBe(false);
	});

	it('coming back to the same link keeps the card open', () => {
		const { intent, onOpen, onClose } = setup();
		intent.enter('bob');
		vi.advanceTimersByTime(1000);
		intent.leave();
		intent.enter('bob');
		vi.advanceTimersByTime(2000);
		expect(onOpen).toHaveBeenCalledOnce();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('another link closes the open card and opens its own after the delay', () => {
		const { intent, onOpen, onClose } = setup();
		intent.enter('bob');
		vi.advanceTimersByTime(1000);
		intent.enter('carol');
		expect(onClose).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(1000);
		expect(onOpen).toHaveBeenLastCalledWith('carol');
	});

	it('close() shuts it at once and cancels a pending open', () => {
		const { intent, onOpen, onClose } = setup();
		intent.enter('bob');
		vi.advanceTimersByTime(1000);
		intent.close();
		expect(onClose).toHaveBeenCalledOnce();
		intent.enter('carol');
		intent.close();
		vi.advanceTimersByTime(2000);
		expect(onOpen).toHaveBeenCalledOnce();
		expect(onClose).toHaveBeenCalledOnce(); // nothing was open the second time
	});
});

describe('mentionAt', () => {
	function page() {
		document.body.innerHTML = `
			<div id="outside"><a data-mention="eve" id="eve">@eve</a></div>
			<div id="root">
				<p><a data-mention="bob" id="bob"><bdi id="bob-text">@bob</bdi></a> <a href="/x" id="plain">x</a></p>
				<div class="cm-editor"><a data-mention="carol" id="carol">@carol</a></div>
			</div>`;
		return (id: string) => document.getElementById(id)!;
	}

	it('finds the mention link an event lands in, inside the root only', () => {
		const $ = page();
		expect(mentionAt($('bob-text'), $('root'))).toBe($('bob'));
		expect(mentionAt($('bob'), $('root'))).toBe($('bob'));
		expect(mentionAt($('plain'), $('root'))).toBeNull();
		expect(mentionAt($('eve'), $('root'))).toBeNull();
		expect(mentionAt(null, $('root'))).toBeNull();
		expect(mentionAt(document, $('root'))).toBeNull();
	});

	it('leaves the links inside `skip` to another card (an editor keeps its own)', () => {
		const $ = page();
		expect(mentionAt($('carol'), $('root'))).toBe($('carol'));
		expect(mentionAt($('carol'), $('root'), '.cm-editor')).toBeNull();
		expect(mentionAt($('bob-text'), $('root'), '.cm-editor')).toBe($('bob'));
		// the editor's own card, rooted inside it, still takes them
		expect(mentionAt($('carol'), $('carol').parentElement!)).toBe($('carol'));
	});
});
