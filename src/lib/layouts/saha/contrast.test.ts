// Saha's card text over its tinted surfaces (spec §9: AA in every preset, light and dark). The
// card is `bg-card`, or the muted tint over the page while hovered (/30) or focused (/60: the
// tint replaces bg-card); a poll option's row is `bg-muted` with its share as `bg-primary/15`; the
// accepted answer's box is the opaque page background (CardExtras.svelte).
import { describe, expect, it } from 'vitest';
import type { ThemeTokenName } from '$lib/model/types';
import { AA, contrast, over, schemes, type Rgb } from '../contrast.testkit';

describe("Saha's card colours", () => {
	it.each(schemes())('$name: every text pair clears AA', ({ name, token }) => {
		const card = token('card');
		const page = token('background');
		const muted = token('muted');
		const surfaces: Record<string, Rgb> = {
			card,
			hover: over(muted, page, 0.3),
			focus: over(muted, page, 0.6)
		};
		const pairs: [string, ThemeTokenName, Rgb][] = [];
		for (const [s, bg] of Object.entries(surfaces)) {
			// the header line, the excerpt and the poll's votes line; Solved and "N new"; the title
			for (const fg of ['muted-foreground', 'success', 'card-foreground'] as const)
				pairs.push([`${fg} on the card (${s})`, fg, bg]);
		}
		// a poll option: its label and share, and "Your vote", over the bar and the bare row
		const bar = over(token('primary'), muted, 0.15);
		for (const fg of ['foreground', 'card-foreground'] as const) {
			pairs.push([`${fg} on the poll bar`, fg, bar]);
			pairs.push([`${fg} on the poll row`, fg, muted]);
		}
		// the accepted answer: its green label and its text, on the box
		pairs.push(['success on the answer box', 'success', page]);
		pairs.push(['card-foreground on the answer box', 'card-foreground', page]);
		for (const [what, fg, bg] of pairs)
			expect(contrast(token(fg), bg), `${name}: ${what}`).toBeGreaterThanOrEqual(AA);
	});

	it('the colours this replaced fail, so the check can tell', () => {
		// "Your vote" in green over the bar, and the green label on bg-muted/50 over a focused card
		const fails = schemes().filter(({ token }) => {
			const muted = token('muted');
			const bar = over(token('primary'), muted, 0.15);
			const box = over(muted, over(muted, token('background'), 0.6), 0.5);
			return contrast(token('success'), bar) < AA || contrast(token('success'), box) < AA;
		});
		expect(fails.map((s) => s.name)).toEqual(
			expect.arrayContaining(['mono light', 'sand light', 'ocean light', 'daftar light'])
		);
	});
});
