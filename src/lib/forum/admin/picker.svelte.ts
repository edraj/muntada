// Bulk moderation (round 3): a moderator's selection, as the page holds it. A category page keeps
// one for its thread list (ListPage); the thread page shares `replyPicker` with its posts' footers.
// Each checkbox (BulkCheck) tells the picker its item while it is on the page, so a shift-click's
// range can take items it never ticked one by one. Free of dmart code (see bulkPick.ts).
import type { Reply } from '$lib/model/types';
import { MAX_BULK, pickAfterClick, pickAll, synced, updated, withItems, without } from './bulkPick';

const NONE: ReadonlyMap<string, never> = new Map<string, never>();

export class Picker<T> {
	/** Selecting: the rows or posts show their checkboxes. */
	active = $state(false);
	/** A run is going: the checkboxes and the toolbar's actions wait for it. */
	busy = $state(false);
	/** The last click or Select all left items out (MAX_BULK). */
	capped = $state(false);
	/** What the selection belongs to (the thread page: its thread's path); null: nothing. */
	scope = $state<string | null>(null);
	/** The picked items by key, in the order they were ticked (replaced whole, never mutated). */
	#picked = $state.raw<ReadonlyMap<string, T>>(NONE);
	#anchor: string | null = null;
	/** The items whose checkboxes are on the page now, by key. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
	#known = new Map<string, T>();

	get size(): number {
		return this.#picked.size;
	}

	/** The picked items, in the order they were ticked. */
	get items(): T[] {
		return [...this.#picked.values()];
	}

	get keys(): string[] {
		return [...this.#picked.keys()];
	}

	has(key: string): boolean {
		return this.#picked.has(key);
	}

	/** A checkbox for `key` is on the page; the returned function says it left. */
	register(key: string, item: T): () => void {
		this.#known.set(key, item);
		return () => {
			if (this.#known.get(key) === item) this.#known.delete(key);
		};
	}

	/** A click on `key`'s checkbox (pickAfterClick), `order` being the keys as shown. */
	click(key: string, shift: boolean, order: readonly string[]): void {
		if (this.busy) return;
		const r = pickAfterClick(order, this.#picked, this.#anchor, key, shift);
		this.#anchor = r.anchor;
		this.capped = r.capped;
		this.#picked = withItems(r.picked, this.#picked, this.#known);
	}

	/** Select all: the first MAX_BULK of `rows`. */
	pickAll(rows: readonly { key: string; item: T }[]): void {
		if (this.busy) return;
		for (const r of rows) this.#known.set(r.key, r.item);
		const r = pickAll(
			rows.map((x) => x.key),
			MAX_BULK
		);
		this.capped = r.capped;
		this.#picked = withItems(r.picked, this.#picked, this.#known);
	}

	/** Unticks `keys` (a run's done items, or Clear). */
	drop(keys: Iterable<string>): void {
		this.#picked = without(this.#picked, keys);
		this.capped = false;
	}

	/** Puts in the latest copy of picked items (a run's: a thread it just locked reads locked). */
	update(items: Iterable<readonly [string, T]>): void {
		this.#picked = updated(this.#picked, items);
	}

	/**
	 * Keeps the picked items still on the page (`rows`, by key) with their latest copy; the rest
	 * are unticked (another moderator moved or deleted them). Not while a run is going.
	 */
	sync(rows: ReadonlyMap<string, T>): void {
		if (this.busy || this.#picked.size === 0) return;
		const next = synced(this.#picked, rows);
		if (next) this.#picked = next;
	}

	/** Starts selecting (nothing ticked yet). */
	start(scope: string | null = this.scope): void {
		this.scope = scope;
		this.#reset();
		this.active = true;
	}

	/**
	 * Stops selecting and forgets the selection: not while a run is going, unless `force` (the
	 * page is left: the run, which has its own copy of the items, stops after the one in hand).
	 */
	stop(force = false): void {
		if (this.busy && !force) return;
		this.#reset();
		this.active = false;
	}

	#reset(): void {
		this.#picked = NONE;
		this.#anchor = null;
		this.capped = false;
	}
}

/** The thread page's reply selection ("Select replies"); `scope` is its thread's path. */
export const replyPicker = new Picker<Reply>();
