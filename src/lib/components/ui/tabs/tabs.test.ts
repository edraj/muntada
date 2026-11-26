import { describe, expect, it } from 'vitest';
import content from './tabs-content.svelte?raw';
import list from './tabs-list.svelte?raw';
import trigger from './tabs-trigger.svelte?raw';
import root from './tabs.svelte?raw';

// bits-ui marks the tabs parts with `data-orientation="horizontal|vertical"` and each trigger with
// `data-state="active|inactive"` (bits-ui/dist/bits/tabs/tabs.svelte.js). Tailwind's bare
// `data-horizontal:` / `data-vertical:` / `data-active:` variants match `[data-horizontal]` /
// `[data-vertical]` / `[data-active]`, which bits-ui never sets, so they never apply (UI-1: the
// tab list sat beside the panel instead of above it, and the active tab had no highlight).

const all = {
	'tabs.svelte': root,
	'tabs-list.svelte': list,
	'tabs-trigger.svelte': trigger,
	'tabs-content.svelte': content
};

describe('ui/tabs class variants', () => {
	it('stacks the list above the panel when horizontal', () => {
		expect(root).toContain('data-[orientation=horizontal]:flex-col');
	});

	it('highlights the active trigger through data-state', () => {
		expect(trigger).toContain('data-[state=active]:bg-background');
		expect(trigger).toContain('group-data-[orientation=horizontal]/tabs:after:bottom-[-5px]');
		expect(list).toContain('group-data-[orientation=vertical]/tabs:flex-col');
	});

	it('uses no data variant that bits-ui never sets', () => {
		for (const [file, source] of Object.entries(all)) {
			const bad = source.match(/(?<![\w[-])(group-)?data-(horizontal|vertical|active)[:/]/g);
			expect(bad, file).toBeNull();
		}
	});
});
