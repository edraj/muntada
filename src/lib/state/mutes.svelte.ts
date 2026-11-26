import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { toast } from 'svelte-sonner';
import { isolate } from '$lib/forum/badges/display';
import { cachedTopicFollows, followsTopic, unfollowTopic } from '$lib/forum/followTopics';
import {
	NO_MUTES,
	fetchMutes,
	saveMutes,
	setIgnored,
	setMutedCategory,
	type StoredMutes
} from '$lib/forum/mutes';
import { needsForumUpdate } from '$lib/forum/upgrade';
import { prefsPath } from '$lib/model/paths';
import type { MuteList } from '$lib/model/types';
import { cached, type Cached } from './cache.svelte';
import { session } from './session.svelte';

/**
 * The member's mute list through the shared cache, read once: only the member changes it, and
 * each change refreshes it here and in their other tabs (saveMutes), so it has no max age.
 */
export function cachedMutes(user: string): Cached<StoredMutes> {
	return cached(`mutes:${user}`, [prefsPath(user)], () => fetchMutes(user), {
		maxAgeMs: Infinity
	});
}

const sameList = (a: MuteList, b: MuteList) =>
	a.members.join('\n') === b.members.join('\n') &&
	a.categories.join('\n') === b.categories.join('\n');

/**
 * The signed-in member's mutes (quick wins §3): who they ignore and which categories they mute,
 * one record read once through the cache. A change shows at once and is saved behind it (changes
 * are saved one after another, each with the whole list); a refused or failed save puts back what
 * dmart has. On a forum not updated since mutes came, the first refused save says so once and the
 * controls hide (`refused`). Visitors have no mutes.
 */
class Mutes {
	/** The list the member asked for while it is being saved, shown in place of the stored one. */
	#asked = $state.raw<{ user: string; stored: StoredMutes } | null>(null);
	/** dmart refused a save (needsForumUpdate): the controls hide until the page is reloaded. */
	refused = $state(false);
	#writes = 0;
	#chain: Promise<unknown> = Promise.resolve();
	// bookkeeping, not reactive state
	#listeners = new Set<() => void>();

	#me(): string | null {
		return session.isMember ? (session.user?.shortname ?? null) : null;
	}

	/**
	 * The signed-in member's cached read, in a derived of its own (as ListPage's `joinedQ`): a
	 * derived never depends on state created while it runs, so a reader that created the cache
	 * entry itself (the first page to ask) would not see its data arrive and would wait forever.
	 */
	#query = $derived.by((): Cached<StoredMutes> | null => {
		const me = this.#me();
		return me ? cachedMutes(me) : null;
	});

	/** The signed-in member's stored mutes (`#asked` while a change is saving). */
	#stored(me: string): StoredMutes | undefined {
		const asked = this.#asked;
		if (asked && asked.user === me) return asked.stored;
		const q = this.#query;
		if (!q) return undefined;
		if (q.data) return q.data;
		return q.error ? { list: NO_MUTES, exists: false } : undefined;
	}

	/**
	 * The signed-in member's mutes: undefined while the first read is on its way; none for a
	 * visitor, or when the read failed (the forum works without them).
	 */
	get list(): MuteList | undefined {
		const me = this.#me();
		return me ? this.#stored(me)?.list : NO_MUTES;
	}

	/** Whether the member ignores `user` (false while unknown). */
	ignores(user: string): boolean {
		return this.list?.members.includes(user) ?? false;
	}

	/** Whether the member muted the category `key` (false while unknown). */
	mutes(key: string): boolean {
		return this.list?.categories.includes(key) ?? false;
	}

	/**
	 * `user`'s mutes once they are read, for code outside components (the bell counts what it
	 * shows). Never rejects: a failed read is no mutes.
	 */
	async load(user: string): Promise<MuteList> {
		const asked = this.#asked;
		if (asked && asked.user === user) return asked.stored.list;
		const q = cachedMutes(user);
		if (!q.data && !q.error) await q.refresh();
		return q.data?.list ?? NO_MUTES;
	}

	/** Calls `fn` after each change of the member's mutes here (asked, saved or put back). */
	onChange(fn: () => void): () => void {
		this.#listeners.add(fn);
		return () => {
			this.#listeners.delete(fn);
		};
	}

	#changed(): void {
		for (const fn of this.#listeners) {
			try {
				fn();
			} catch (e) {
				console.error('montada: mute listener failed', e);
			}
		}
	}

	/** Ignores `user` (on) or stops ignoring them; `name` is how the confirmation names them. */
	async setIgnored(user: string, on: boolean, name = user): Promise<void> {
		if (on && user === this.#me()) return;
		await this.#change((m) => setIgnored(m, user, on), on ? 'ignored' : 'unignored', name);
	}

	/**
	 * Mutes the category `key` (on) or unmutes it; `name` is how the confirmation names it. Muting
	 * a category the member follows (round 2) unfollows it too, once the mute is saved.
	 */
	async setMuted(key: string, on: boolean, name = key): Promise<void> {
		const me = this.#me();
		const saved = await this.#change(
			(m) => setMutedCategory(m, key, on),
			on ? 'muted' : 'unmuted',
			name
		);
		if (!on || !saved || !me) return;
		try {
			const follows = cachedTopicFollows(me);
			// unread or failed: try the delete anyway (a missing follow is fine)
			if (follows.data && !followsTopic(follows.data, 'category', key)) return;
			await unfollowTopic(me, 'category', key);
		} catch (e) {
			console.warn('montada: unfollowing a muted category failed', e);
		}
	}

	/** What a change starts from: the list asked for last, or the one read (none if unread). */
	#base(user: string): StoredMutes | undefined {
		const asked = this.#asked;
		return asked && asked.user === user ? asked.stored : cachedMutes(user).data;
	}

	/** Applies `edit` and saves it; resolves with whether the stored list now has the change. */
	async #change(edit: (m: MuteList) => MuteList, done: string, name: string): Promise<boolean> {
		const me = this.#me();
		if (!me || this.refused) return false;
		const t = get(_);
		let base = this.#base(me);
		if (!base) {
			// Not read, or the read failed: a change starts from what is stored, never from the
			// empty list the filters fall back to (saving that would wipe the stored mutes).
			const q = cachedMutes(me);
			await q.refresh();
			base = this.#base(me);
			if (!base) {
				toast.error(t('mutes.save_failed'), { description: q.error?.message });
				return false;
			}
		}
		const list = edit(base.list);
		if (sameList(list, base.list)) return true;
		const stored = base;
		this.#asked = { user: me, stored: { list, exists: base.exists } };
		this.#changed();
		this.#writes++;
		// One save at a time, each with the whole list asked for and `exists` as the save before
		// it left it (marked in the chain itself, before the next save starts).
		const save = this.#chain
			.then(() => {
				const asked = this.#asked;
				const exists = asked && asked.user === me ? asked.stored.exists : stored.exists;
				return saveMutes(me, list, exists);
			})
			.then(() => {
				const asked = this.#asked;
				if (asked && asked.user === me)
					this.#asked = { user: me, stored: { ...asked.stored, exists: true } };
			});
		this.#chain = save.catch(() => {});
		let failed = false;
		try {
			await save;
			toast.success(t(`mutes.${done}`, { values: { name: isolate(name) } }));
		} catch (e) {
			failed = true;
			if (needsForumUpdate(e)) {
				// the forum predates mutes: say so once, quietly, and hide the controls
				if (!this.refused) toast(t('upgrade.needed'), { description: t('upgrade.needed_hint') });
				this.refused = true;
			} else {
				toast.error(t('mutes.save_failed'), {
					description: e instanceof Error ? e.message : undefined
				});
			}
		} finally {
			if (--this.#writes === 0) {
				// the last change is in (or one failed): show what dmart has from now on
				const q = cachedMutes(me);
				await q.refresh();
				// refresh() may hand back a read that started before the save: read once more
				if (!failed && q.data && !sameList(q.data.list, list)) await q.refresh();
				if (this.#writes === 0) {
					this.#asked = null;
					this.#changed();
				}
			}
		}
		return !failed;
	}
}

export const mutes = new Mutes();
