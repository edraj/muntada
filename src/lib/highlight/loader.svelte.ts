/**
 * Loads the code highlighter (hljs.ts, its own chunk) the first time a post needs it. Rendered
 * HTML is cached (markdown.ts): a post rendered while it loads is left out of the cache, and
 * whoever rendered it inside a `$derived` or an effect renders again once it settles (`settled`
 * is read on that path), this time coloured and cached.
 */
type Highlighter = typeof import('./hljs');

let loaded: Highlighter | null = null;
let failed = false;
let loading: Promise<void> | null = null;
let settled = $state(0);

const track = () => settled;

/**
 * The highlighter, 'unavailable' when it could not load (posts stay plain, nothing retries), or
 * null while it loads (the first call starts it).
 */
export function highlighter(): Highlighter | 'unavailable' | null {
	if (loaded) return loaded;
	if (failed) return 'unavailable';
	track();
	loading ??= import('./hljs')
		.then(
			(m) => {
				loaded = m;
			},
			() => {
				failed = true;
			}
		)
		.then(() => {
			settled++;
		});
	return null;
}

/** Settles once the highlighter has loaded or failed (for tests); starts loading it. */
export function highlighterSettled(): Promise<void> {
	highlighter();
	return loading ?? Promise.resolve();
}
