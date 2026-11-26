import { describe, expect, it } from 'vitest';
import { REACTION_ICON_KEYS } from '$lib/model/reactionIcons';
import { reactionIconComponent } from './ReactionIcon.svelte';

describe('ReactionIcon', () => {
	it('draws every icon a reaction kind may have', () => {
		for (const key of REACTION_ICON_KEYS) expect(reactionIconComponent(key), key).toBeTruthy();
	});
});
