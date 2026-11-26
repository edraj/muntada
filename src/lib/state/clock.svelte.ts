import { onRefocus } from './cache.svelte';

/** How often the clock moves on: what a list's relative times ("4m") show to the minute. */
export const CLOCK_TICK_MS = 60_000;

/**
 * The time for a part that shows times relative to now ("4m", "Yesterday", "N today"): it moves on
 * once a minute while the part is mounted, and at once when the window comes back (focus, or the
 * tab shown again), so a tab left open overnight doesn't keep yesterday's "today". Call during a
 * component's init (it runs an effect); read `now`. Only what reads `now` re-runs: a list's pages
 * aren't fetched again.
 */
export function minuteClock(): { readonly now: Date } {
	let ms = $state(Date.now());
	$effect(() => {
		const tick = () => (ms = Date.now());
		const timer = setInterval(tick, CLOCK_TICK_MS);
		const off = onRefocus(tick);
		return () => {
			clearInterval(timer);
			off();
		};
	});
	return {
		get now() {
			// a fresh snapshot each read, never mutated: the reactive part is `ms`
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			return new Date(ms);
		}
	};
}
