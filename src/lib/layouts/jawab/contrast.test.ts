// Jawab's row text over its surfaces (spec §9: AA in every preset, light and dark, the answer
// box's green and red states included). A row sits on the page background, tinted by the muted
// token while hovered (/30) or focused (/60); the accepted box is filled with the success token
// (JawabRow.svelte).
import { describe, expect, it } from 'vitest';
import { AA, contrast, over, schemes, type Rgb } from '../contrast.testkit';

describe("Jawab's row colours", () => {
	it.each(schemes())('$name: every text pair clears AA', ({ name, token }) => {
		const page = token('background');
		const muted = token('muted');
		const surfaces: Record<string, Rgb> = {
			page,
			hover: over(muted, page, 0.3),
			focus: over(muted, page, 0.6)
		};
		for (const [s, bg] of Object.entries(surfaces)) {
			// the excerpt and the meta line; the title; the answered (green) and none (red) boxes
			for (const fg of ['muted-foreground', 'foreground', 'success', 'destructive'] as const)
				expect(contrast(token(fg), bg), `${name}: ${fg} on the row (${s})`).toBeGreaterThanOrEqual(
					AA
				);
		}
		// the accepted box: the page's colour on the filled green
		expect(
			contrast(token('background'), token('success')),
			`${name}: accepted`
		).toBeGreaterThanOrEqual(AA);
	});
});
