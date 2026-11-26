/**
 * Watches `read()` from inside a `$derived` under an effect, the way a component reads shared
 * state (not a test file: vitest's unit project only collects `*.test.ts`). `seen` gets each value
 * the effect sees; call `flush()` (flushSync) to run pending effects, and `stop()` when done.
 */
import { flushSync } from 'svelte';

export function watchDerived<T>(read: () => T): { seen: T[]; flush(): void; stop(): void } {
	const seen: T[] = [];
	const stop = $effect.root(() => {
		const value = $derived(read());
		$effect(() => {
			seen.push(value);
		});
	});
	return { seen, flush: () => flushSync(), stop };
}
