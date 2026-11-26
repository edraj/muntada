/*
 * What the card-feed layouts (Saha, Jawab) read of the forum's shape: which card a page's side
 * column shows, the top-level categories, and whether a thread is a question (of a Q&A post
 * type). Only their lazy parts import it (one small chunk their shells, lists and threads share).
 */
import { navAt } from '$lib/nav';
import type { Category, ForumSettings, Thread } from '$lib/model/types';

export type Side = { kind: 'forum' } | { kind: 'category'; key: string };

/**
 * Which card the side column shows: the forum's on a list page or search, a category's on its
 * own page, none on any other page (threads, profile, new thread, notifications).
 */
export function sideFor(
	pathname: string,
	settings: Pick<ForumSettings, 'home'> | null
): Side | null {
	const path = pathname.replace(/\/+$/, '') || '/';
	if (path === '/search') return { kind: 'forum' };
	const at = navAt(path, settings);
	if (!at) return null;
	return 'category' in at ? { kind: 'category', key: at.category } : { kind: 'forum' };
}

/**
 * The top-level categories among `categories`, in their order: those without a parent, and those
 * whose parent is themselves or not among them (a readable sub-forum of a parent the reader
 * can't see stands on its own).
 */
export function topLevel<C extends Pick<Category, 'key' | 'parent'>>(
	categories: readonly C[]
): C[] {
	return categories.filter(
		(c) => !c.parent || c.parent === c.key || !categories.some((x) => x.key === c.parent)
	);
}

/** Whether `thread` is of one of the forum's Q&A post types. */
export function isQa(
	thread: Pick<Thread, 'postType'>,
	settings: Pick<ForumSettings, 'post_types'> | null | undefined
): boolean {
	return settings?.post_types.find((p) => p.key === thread.postType)?.qa === true;
}
