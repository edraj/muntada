// Drag to reorder a list of rows: the drop position by the row's vertical midpoint, and the key
// to place the dragged row before (the order math is in adminLists). Each list keeps its own
// saving and keyboard path.
import { beforeKeyFor } from '$lib/forum/admin/adminLists';

export class DragReorder {
	dragKey = $state<string | null>(null);
	dropAt = $state<{ key: string; after: boolean } | null>(null);

	/** A drag starts on `key`; refused while `locked`. */
	start(e: DragEvent, key: string, locked: boolean): void {
		if (locked) {
			e.preventDefault();
			return;
		}
		this.dragKey = key;
		e.dataTransfer?.setData('text/plain', key);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	/** Over `key`: a drop target only inside the dragged row's own group. */
	over(e: DragEvent, key: string, sameGroup: boolean): void {
		if (!this.dragKey || this.dragKey === key || !sameGroup) return;
		e.preventDefault();
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		this.dropAt = { key, after: e.clientY > box.top + box.height / 2 };
	}

	leave(key: string): void {
		if (this.dropAt?.key === key) this.dropAt = null;
	}

	/** Dropped on `key`: what to move and before which key, or null when nothing changes. */
	drop(
		e: DragEvent,
		key: string,
		siblings: readonly string[]
	): { moved: string; before: string | null } | null {
		e.preventDefault();
		const moved = this.dragKey;
		const at = this.dropAt;
		this.end();
		if (!moved || !at || at.key !== key) return null;
		const before = beforeKeyFor(siblings, moved, at);
		return before === undefined ? null : { moved, before };
	}

	end(): void {
		this.dragKey = null;
		this.dropAt = null;
	}
}
