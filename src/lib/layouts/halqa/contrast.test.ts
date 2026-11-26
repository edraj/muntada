// Halqa's text over its surfaces (spec 2026-12-03 §4; the layouts' rule: AA in every preset, light
// and dark). The list column and the bubbles are `bg-card`; a hovered row the muted tint over it
// (/30); the open row `bg-accent`, where the secondary text takes the accent's own foreground
// (ConversationRow); the reader's own bubble `bg-accent` with `--muted-foreground` and `--primary`
// (its links, underlined) set to the accent's foreground (Message); the chips: the current tab
// inverted (foreground on background's place), "N new" and "New" on the primary, "N today" on
// muted; the day separators; the search and reply fields (on the page's colour); the accepted
// answer's green label on a card.
import { describe, expect, it } from 'vitest';
import type { ThemeTokenName } from '$lib/model/types';
import { AA, contrast, over, schemes, type Rgb } from '../contrast.testkit';

describe("Halqa's colours", () => {
	it.each(schemes())('$name: every text pair clears AA', ({ name, token }) => {
		const card = token('card');
		const page = token('background');
		const pairs: [string, Rgb, Rgb][] = [];
		const add = (what: string, fg: ThemeTokenName | Rgb, bg: Rgb) =>
			pairs.push([what, typeof fg === 'string' ? token(fg) : fg, bg]);

		// the list column: titles, previews, times and the plain count, at rest and hovered
		for (const [s, bg] of [
			['card', card],
			['hovered row', over(token('muted'), card, 0.3)]
		] as const) {
			add(`title on the ${s}`, 'foreground', bg);
			add(`preview on the ${s}`, 'muted-foreground', bg);
		}
		// the open row: everything in the accent's foreground, an event badge's tint included
		add('the open row', 'accent-foreground', token('accent'));
		add(
			'an event badge on the open row',
			'accent-foreground',
			over(token('accent-foreground'), token('accent'), 0.1)
		);
		// an event badge (the shared one, primary on its tint) on a row at rest and hovered
		add('an event badge', 'primary', over(token('primary'), card, 0.1));
		add(
			'an event badge on a hovered row',
			'primary',
			over(token('primary'), over(token('muted'), card, 0.3), 0.1)
		);
		// the tabs: the current one inverted, the others on the card
		add('the current tab', 'background', token('foreground'));
		add('a tab', 'foreground', card);
		// the badges
		add('"N new" and "New"', 'primary-foreground', token('primary'));
		add('"N today"', 'foreground', token('muted'));
		add('Closed', 'muted-foreground', card);
		// the chat: a bubble's text and its links, the name line and time on the page
		add("someone's bubble", 'card-foreground', card);
		add("a link in someone's bubble", 'primary', card);
		add('the name line and times', 'muted-foreground', page);
		add('the accepted answer label', 'success', card);
		add("the reader's own accepted mark", 'success', page);
		// the reader's own bubble: its text, its links and what is muted elsewhere (In reply to) are
		// all in the accent's foreground there
		add('my bubble', 'accent-foreground', token('accent'));
		// a quote inside a bubble: the text on the muted block
		add('a quote in a bubble', 'foreground', token('muted'));
		// the day separator, the pinned strip and the composer's field
		add('a day separator', 'muted-foreground', card);
		add('the pinned strip', 'foreground', card);
		add("the composer's field and the search field", 'muted-foreground', page);
		// the rail's current item
		add("the rail's current item", 'accent-foreground', token('accent'));

		for (const [what, fg, bg] of pairs)
			expect(contrast(fg, bg), `${name}: ${what}`).toBeGreaterThanOrEqual(AA);
	});

	it('the colours this avoided fail, so the check can tell', () => {
		// muted text on the open row's accent (the mockup's), and links on my bubble's accent
		const muted = schemes().filter(
			({ token }) => contrast(token('muted-foreground'), token('accent')) < AA
		);
		expect(muted.map((s) => s.name)).toEqual(expect.arrayContaining(['ocean light']));
		const links = schemes().filter(({ token }) => contrast(token('primary'), token('accent')) < AA);
		expect(links.map((s) => s.name)).toEqual(expect.arrayContaining(['sand light']));
	});
});
