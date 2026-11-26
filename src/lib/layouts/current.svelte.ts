/*
 * The layout a page uses, fixed at each navigation (layout themes spec §6.2): the front layout
 * snapshots the forum's settings and categories at mount and in afterNavigate, so a settings
 * change mid-page never swaps the layout under the reader. The shell follows the forum.
 */
import type { Category, ForumSettings } from '$lib/model/types';
import type { LayoutKey } from './keys';
import { forumLayoutOf } from './resolve';

let forum = $state<LayoutKey>('default');
let categories = $state.raw<readonly Category[]>([]);

export const pageLayout = {
	get shell(): LayoutKey {
		return forum;
	},
	get forum(): LayoutKey {
		return forum;
	},
	get categories(): readonly Category[] {
		return categories;
	}
};

/** Copies the forum's layout and categories into `pageLayout`. Only the front layout calls it. */
export function snapshotLayout(settings: ForumSettings | null, cats: readonly Category[]): void {
	forum = forumLayoutOf(settings);
	categories = cats;
}
