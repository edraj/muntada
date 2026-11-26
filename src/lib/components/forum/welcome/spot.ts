/*
 * Where the welcome checklist sits on the home page: at the top of the side column in the layouts
 * whose shell has one beside the home page (Saha's and Jawab's, from 1100px), else above the list
 * (Default, Classic, Halqa, and Saha and Jawab below 1100px, where their side column drops under
 * a list that loads more as it is scrolled, out of reach).
 */
import type { LayoutKey } from '$lib/layouts/keys';

/** The layouts whose shell draws a side column beside the home page. */
export const SIDE_COLUMN_LAYOUTS: readonly LayoutKey[] = ['saha', 'jawab'];

/** From this width their side column sits beside the content (68.75rem: 1100px, as their shells). */
export const SIDE_BESIDE_QUERY = 'min-width: 68.75rem';

/** Where the card goes in `layout`'s shell, `wide` when SIDE_BESIDE_QUERY matches. */
export function welcomeSpot(layout: LayoutKey, wide: boolean): 'side' | 'main' {
	return wide && SIDE_COLUMN_LAYOUTS.includes(layout) ? 'side' : 'main';
}
