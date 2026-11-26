/*
 * Read tracking for a post's element (spec §7): `passWatch` fed by an IntersectionObserver.
 * Shared by every layout's post (Default's PostItem, Classic's ClassicPost).
 */
import { passWatch, SIGHTING_THRESHOLDS } from './opening';

/**
 * Calls `onpass` once `node` is passed: at least half visible for a second while the page is
 * visible, or gone through the top of the screen after being on it at all (an exit while
 * `settling` doesn't count). Returns the cleanup, for an effect to return.
 */
export function observePass(
	node: Element,
	onpass: () => void,
	settling?: () => boolean
): () => void {
	const watch = passWatch({
		onpass: () => {
			io.disconnect();
			onpass();
		},
		viewportHeight: () => window.innerHeight,
		settling,
		pageVisible: () => document.visibilityState === 'visible'
	});
	const io = new IntersectionObserver(
		(entries) => {
			for (const e of entries) watch.sight(e);
		},
		{ threshold: SIGHTING_THRESHOLDS }
	);
	io.observe(node);
	return () => {
		io.disconnect();
		watch.stop();
	};
}
