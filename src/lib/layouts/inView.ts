import type { Attachment } from 'svelte/attachments';

/**
 * Attachment: calls `onEnter` once, the first time the element comes within
 * `rootMargin` of the viewport, then stops observing. Without
 * IntersectionObserver (old browsers, SSR-less tests) it calls `onEnter` at once.
 */
export function inView(onEnter: () => void, rootMargin = '100% 0px'): Attachment<HTMLElement> {
	return (node) => {
		if (typeof IntersectionObserver === 'undefined') {
			onEnter();
			return;
		}
		let done = false;
		const io = new IntersectionObserver(
			(entries) => {
				if (done || !entries.some((e) => e.isIntersecting)) return;
				done = true;
				io.disconnect();
				onEnter();
			},
			{ rootMargin }
		);
		io.observe(node);
		return () => io.disconnect();
	};
}
