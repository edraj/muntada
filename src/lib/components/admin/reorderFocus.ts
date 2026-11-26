// Keeps the keyboard where it was on the back office's reorderable lists (categories, member
// tags): a move disables the arrows while it saves, and may take the row to another page, so the
// focus can drop to the page. Rows mark their arrows `data-reorder="up" | "down"` and their Edit
// link `data-edit`.
import { tick } from 'svelte';

/**
 * Puts the focus back on the `dir` arrow of the row `rowId` (the other arrow when that one is
 * disabled, as at either end of the list, then the row's Edit link), but only when the focus
 * was lost: one the admin already moved elsewhere is left alone.
 */
export async function refocusReorder(rowId: string, dir: 'up' | 'down'): Promise<void> {
	await tick();
	const now = document.activeElement;
	if (now && now !== document.body && now.isConnected) return;
	const row = document.getElementById(rowId);
	const other = dir === 'up' ? 'down' : 'up';
	const target = [`[data-reorder="${dir}"]`, `[data-reorder="${other}"]`, '[data-edit]']
		.map((sel) => row?.querySelector<HTMLElement>(sel))
		.find((el) => el && !(el instanceof HTMLButtonElement && el.disabled));
	target?.focus();
}
