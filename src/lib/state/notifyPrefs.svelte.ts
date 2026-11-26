import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { toast } from 'svelte-sonner';
import { fetchNotifyPrefs, saveNotifyPrefs, type StoredNotifyPrefs } from '$lib/forum/notifyPrefs';
import { needsForumUpdate } from '$lib/forum/upgrade';
import { prefsPath } from '$lib/model/paths';
import { DEFAULT_NOTIFY_PREFS, samePrefs, type NotifyPrefs } from '$lib/model/notifyPrefs';
import { cached, type Cached } from './cache.svelte';
import { session } from './session.svelte';

/**
 * The member's notification settings through the shared cache, read once: only the member changes
 * them, and each change refreshes them here and in their other tabs (saveNotifyPrefs), so they
 * have no max age.
 */
export function cachedNotifyPrefs(user: string): Cached<StoredNotifyPrefs> {
	return cached(`notifyprefs:${user}`, [prefsPath(user)], () => fetchNotifyPrefs(user), {
		maxAgeMs: Infinity
	});
}

/**
 * The signed-in member's notification settings (round 3, feature 6): which alert groups show and
 * their quiet hours, one entry read once through the cache. A change shows at once and is saved
 * behind it (one save at a time, each with the whole settings); a refused or failed save puts back
 * what dmart has. On a forum not updated since, a refused save says so once and the settings hide
 * (`refused`). Visitors have none.
 */
class NotifyPrefsState {
	/** The settings the member asked for while they are being saved, shown in place of the stored. */
	#asked = $state.raw<{ user: string; stored: StoredNotifyPrefs } | null>(null);
	/** dmart refused a save (needsForumUpdate): the settings hide until the page is reloaded. */
	refused = $state(false);
	/** Saves in flight. */
	saving = $state(0);
	#chain: Promise<unknown> = Promise.resolve();
	// bookkeeping, not reactive state
	#listeners = new Set<() => void>();

	#me(): string | null {
		return session.isMember ? (session.user?.shortname ?? null) : null;
	}

	/** The cached read in a derived of its own (see mutes.svelte.ts #query). */
	#query = $derived.by((): Cached<StoredNotifyPrefs> | null => {
		const me = this.#me();
		return me ? cachedNotifyPrefs(me) : null;
	});

	#stored(me: string): StoredNotifyPrefs | undefined {
		const asked = this.#asked;
		if (asked && asked.user === me) return asked.stored;
		const q = this.#query;
		if (!q) return undefined;
		if (q.data) return q.data;
		return q.error ? { prefs: DEFAULT_NOTIFY_PREFS, exists: false } : undefined;
	}

	/**
	 * The signed-in member's settings: undefined while the first read is on its way; the defaults
	 * for a visitor, or when the read failed (everything shows).
	 */
	get prefs(): NotifyPrefs | undefined {
		const me = this.#me();
		return me ? this.#stored(me)?.prefs : DEFAULT_NOTIFY_PREFS;
	}

	/**
	 * `user`'s settings once they are read, for code outside components (the bell counts what it
	 * shows). Never rejects: a failed read is the defaults.
	 */
	async load(user: string): Promise<NotifyPrefs> {
		const asked = this.#asked;
		if (asked && asked.user === user) return asked.stored.prefs;
		const q = cachedNotifyPrefs(user);
		if (!q.data && !q.error) await q.refresh();
		return q.data?.prefs ?? DEFAULT_NOTIFY_PREFS;
	}

	/** Calls `fn` after each change of the member's settings here (asked, saved or put back). */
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
				console.error('montada: notification settings listener failed', e);
			}
		}
	}

	/** What a change starts from: the settings asked for last, or the ones read (none if unread). */
	#base(user: string): StoredNotifyPrefs | undefined {
		const asked = this.#asked;
		return asked && asked.user === user ? asked.stored : cachedNotifyPrefs(user).data;
	}

	/** Applies `edit` and saves it; resolves with whether dmart now has the change. */
	async change(edit: (p: NotifyPrefs) => NotifyPrefs): Promise<boolean> {
		const me = this.#me();
		if (!me || this.refused) return false;
		const t = get(_);
		let base = this.#base(me);
		if (!base) {
			// Not read, or the read failed: a change starts from what is stored, never from the
			// defaults the bell falls back to (saving those would wipe the stored settings).
			const q = cachedNotifyPrefs(me);
			await q.refresh();
			base = this.#base(me);
			if (!base) {
				toast.error(t('notifyprefs.save_failed'), { description: q.error?.message });
				return false;
			}
		}
		const prefs = edit(base.prefs);
		if (samePrefs(prefs, base.prefs)) return true;
		const stored = base;
		this.#asked = { user: me, stored: { prefs, exists: base.exists } };
		this.#changed();
		this.saving++;
		// one save at a time, each with the whole settings and `exists` as the save before left it
		const save = this.#chain
			.then(() => {
				const asked = this.#asked;
				const exists = asked && asked.user === me ? asked.stored.exists : stored.exists;
				return saveNotifyPrefs(me, prefs, exists);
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
		} catch (e) {
			failed = true;
			if (needsForumUpdate(e)) {
				// the forum predates the settings: say so once, quietly, and hide them
				if (!this.refused) toast(t('upgrade.needed'), { description: t('upgrade.needed_hint') });
				this.refused = true;
			} else {
				toast.error(t('notifyprefs.save_failed'), {
					description: e instanceof Error ? e.message : undefined
				});
			}
		} finally {
			if (--this.saving === 0) {
				// the last change is in (or one failed): show what dmart has from now on
				const q = cachedNotifyPrefs(me);
				await q.refresh();
				// refresh() may hand back a read that started before the save: read once more
				if (!failed && q.data && !samePrefs(q.data.prefs, prefs)) await q.refresh();
				if (this.saving === 0) {
					this.#asked = null;
					this.#changed();
				}
			}
		}
		return !failed;
	}
}

export const notifyPrefs = new NotifyPrefsState();
