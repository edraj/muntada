/*
 * What a layout supplies (layout themes spec §6), one set of parts per surface: the public shell,
 * the category index, the list parts and the thread view. Each surface has its own registry
 * (`shellParts`, `indexParts`, `listParts`, `threadParts`), so a page loads only its own surface's
 * parts. A layout's paging mode is static per-key metadata (`LAYOUT_PAGING` in keys.ts), not a part.
 */
import type { Component, Snippet } from 'svelte';
import type { Category } from '$lib/model/types';
import type { TableItem } from '$lib/components/lists/rowView';
import type { ThreadViewModel } from './threadModel';

export interface ShellProps {
	children: Snippet;
	/** Threads active today per category key, for Saha's side column; undefined while loading or on other shells. */
	active: ReadonlyMap<string, number> | undefined;
	onsearch: () => void;
}

export interface ThreadTableProps {
	items: TableItem[];
	focus?: number | null;
	showCategory?: boolean;
	loading?: boolean;
	ctx: { now: Date; joinedAt: Date | null };
	empty?: Snippet;
	/** Rendered inside each row under its topic (the item and its index). */
	below?: Snippet<[TableItem, number]>;
	/**
	 * Rendered at each row's start while a moderator selects rows (bulk moderation: its
	 * checkbox), outside the row's links (the item and its index).
	 */
	pick?: Snippet<[TableItem, number]>;
}

export interface ListHeadingProps {
	title: string;
	category: Category | null;
	newHref: string | null;
	/** Shown under the heading (a category's intro). */
	children?: Snippet;
}

export interface CategoryIntroProps {
	category: Category;
	parent: Category | null;
	subs: Category[];
}

/** The public shell: the front layout draws every public page inside it. */
export interface ShellParts {
	Shell: Component<ShellProps>;
}

/** The category index: the categories page, and the home page when it shows the categories. */
export interface IndexParts {
	CategoryIndex: Component<Record<string, never>>;
}

/** The list parts: the thread lists, a category page and search. */
export interface ListParts {
	ListHeading: Component<ListHeadingProps>;
	ThreadTable: Component<ThreadTableProps>;
	CategoryIntro: Component<CategoryIntroProps>;
}

/** The thread page, drawn from the model the page feeds it. */
export interface ThreadParts {
	ThreadView: Component<{ model: ThreadViewModel }>;
	/**
	 * The view draws the author's replies waiting for review itself (WaitingPosts), where its own
	 * frame puts them (Halqa: in the chat, above the docked reply box); else the thread page draws
	 * them under the view.
	 */
	ownsWaiting?: boolean;
}
