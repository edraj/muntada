import { goto } from '$app/navigation';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { toast } from 'svelte-sonner';
import {
	countUnread,
	listMyNotifications,
	markAllRead as markAllReadIn,
	markManyRead as markManyReadIn,
	markRead as markReadIn,
	notificationPath,
	type InboxItem
} from '$lib/forum/notifications';
import { NO_MUTES, hidesAlert, isMuteEmpty } from '$lib/forum/mutes';
import { getProfile } from '$lib/forum/profiles';
import { inboxPath, parsePostSubpath, repliesSubpath } from '$lib/model/paths';
import type { ForumNotification } from '$lib/model/types';
import { href } from '$lib/nav';
import { invalidate } from './cache.svelte';
import { live, type LiveEvent } from './live.svelte';
import { mutes } from './mutes.svelte';
import { session } from './session.svelte';

const PAGE = 20;
const RELOAD_MS = 300; // inbox events (e.g. mark-all-read in another tab) coalesce into one reload
const MAX_TOASTS = 3;
/** "Load more" reads on while the mutes hide everything it brings, this many pages at most. */
const MORE_PAGES = 5;
// First-strong isolate / pop directional isolate (built from code points: no raw bidi characters in source).
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

type Timer = ReturnType<typeof setTimeout>;

/** The i18n key of the phrase that follows the actor's name ("replied to your post", …). */
export function notificationPhraseKey(n: Pick<InboxItem, 'kind' | 'action'>): string {
	// the moderation round's actions keep their words with their feature (feature 7)
	if (
		n.kind === 'moderation' &&
		(n.action === 'warned' || n.action === 'suspended' || n.action === 'unsuspended')
	)
		return `suspensions.notif_${n.action}`;
	if (
		n.kind === 'moderation' &&
		(n.action === 'approved' ||
			n.action === 'rejected' ||
			n.action === 'published_reply' ||
			n.action === 'published_mention' ||
			n.action === 'published_quote')
	)
		return `queue.notif_${n.action}`;
	if (n.kind === 'moderation' && n.action) return `engage.notif_moderation_${n.action}`;
	return `engage.notif_${n.kind}`;
}

/**
 * The signed-in user's inbox: newest notifications first, the unread count, and live updates.
 * `NotificationBell` calls `watch(me)` while it is mounted; that loads the inbox and follows
 * creates under `inboxPath(me)` (bump + toast). The inbox is the only channel the live socket
 * hears (see live.svelte.ts), so a notification that arrives live also refreshes the post it
 * points at: the author sees a reply, a lock or an accepted answer without a reload.
 * `items` is an immutable snapshot. It leaves out the alerts the member's mutes hide (an ignored
 * actor, a muted category; never moderation alerts), and so do `unread` and the toasts; paging
 * counts every alert read.
 */
class Notifications {
	/** Every alert read so far, hidden ones included (paging counts them). */
	#all = $state.raw<InboxItem[]>([]);
	unread = $state(0);
	loading = $state(false);
	loaded = $state(false);
	error = $state.raw<Error | null>(null);
	hasMore = $state(false);

	#user: string | null = null;
	#watchers = 0;
	#off: (() => void) | null = null;
	#timer: Timer | null = null;
	#seq = 0;
	#offMutes: (() => void) | null = null;
	// markAllRead runs in progress: their own inbox events are not reloaded (they load at the end)
	#marking = 0;
	// Shortnames created live, waiting for the next load to toast them (bookkeeping only).
	#fresh = new Set<string>();

	/** The alerts shown: what the member's mutes leave of those read. */
	get items(): InboxItem[] {
		const muted = mutes.list ?? NO_MUTES;
		return isMuteEmpty(muted) ? this.#all : this.#all.filter((n) => !hidesAlert(muted, n));
	}

	/** Follows `user`'s inbox until the returned function is called (reference counted). */
	watch = (user: string): (() => void) => {
		if (this.#user !== user) this.#reset(user);
		this.#watchers++;
		this.#off ??= live.on(this.#onEvent);
		// a changed mute list changes what counts as unread
		this.#offMutes ??= mutes.onChange(() => void this.load());
		void this.load();
		let stopped = false;
		return () => {
			if (stopped) return;
			stopped = true;
			if (--this.#watchers > 0) return;
			this.#off?.();
			this.#off = null;
			this.#offMutes?.();
			this.#offMutes = null;
			this.#reset(null);
		};
	};

	/** Reloads the first page(s) and the unread count. Never rejects: failures land in `error`. */
	load = async (): Promise<void> => {
		const user = session.user?.shortname ?? null;
		if (user !== this.#user) this.#reset(user);
		if (!user) return;
		const seq = ++this.#seq;
		const limit = Math.max(PAGE, this.#all.length);
		this.loading = true;
		try {
			const muted = mutes.load(user);
			const [items, unread, list] = await Promise.all([
				listMyNotifications({ limit }),
				muted.then((m) =>
					countUnread(isMuteEmpty(m) ? undefined : (n: InboxItem) => hidesAlert(m, n))
				),
				muted
			]);
			if (seq !== this.#seq) return;
			this.#all = items;
			this.unread = unread;
			this.hasMore = items.length >= limit;
			this.error = null;
			this.loaded = true;
			this.#refreshTargets(items);
			this.#toastFresh(items.filter((n) => !hidesAlert(list, n)));
		} catch (e) {
			if (seq === this.#seq) this.error = e instanceof Error ? e : new Error(String(e));
		} finally {
			if (seq === this.#seq) this.loading = false;
		}
	};

	/**
	 * Appends the next page, and the ones after it while the mutes hide all they bring (at most
	 * MORE_PAGES in one go). Rejects on failure.
	 */
	more = async (): Promise<void> => {
		const user = this.#user;
		if (!user || this.loading) return;
		const seq = this.#seq;
		this.loading = true;
		try {
			for (let i = 0; i < MORE_PAGES; i++) {
				const page = await listMyNotifications({ offset: this.#all.length, limit: PAGE });
				if (seq !== this.#seq || user !== this.#user) return;
				const have = new Set(this.#all.map((n) => n.shortname));
				const fresh = page.filter((n) => !have.has(n.shortname));
				this.#all = [...this.#all, ...fresh];
				this.hasMore = page.length >= PAGE;
				const muted = mutes.list ?? NO_MUTES;
				if (!this.hasMore || fresh.some((n) => !hidesAlert(muted, n))) break;
			}
		} finally {
			if (seq === this.#seq) this.loading = false;
		}
	};

	/** Marks one notification read (shown at once; reverted and rethrown if dmart refuses). */
	markRead = async (n: ForumNotification): Promise<void> => {
		const current = this.#all.find((i) => i.shortname === n.shortname);
		if (current?.read ?? n.read) return;
		const shown = this.#setRead(n.shortname, true);
		try {
			await markReadIn(n);
		} catch (e) {
			if (shown) this.#setRead(n.shortname, false);
			throw e;
		}
	};

	/**
	 * Marks several notifications read in one request (a merged row). Shown at once; if dmart
	 * refuses, some may still have been marked, so the inbox is read back and the error rethrown.
	 */
	markManyRead = async (ns: ForumNotification[]): Promise<void> => {
		const todo = ns.filter(
			(n) => !(this.#all.find((i) => i.shortname === n.shortname)?.read ?? n.read)
		);
		if (!todo.length) return;
		for (const n of todo) this.#setRead(n.shortname, true);
		try {
			await markManyReadIn(todo);
		} catch (e) {
			await this.load();
			throw e;
		}
	};

	/**
	 * Marks everything read: shown at once, then the inbox is read back once at the end (and the
	 * error rethrown if some could not be marked). The inbox events the run causes are not
	 * reloaded while it lasts: a reload then would bring back what dmart has not marked yet.
	 */
	markAllRead = async (): Promise<void> => {
		this.#seq++; // a load in flight would bring the old read states back
		if (this.#timer) clearTimeout(this.#timer); // and so would one already due
		this.#timer = null;
		this.#marking++;
		this.loading = false;
		this.#all = this.#all.map((i) => (i.read ? i : { ...i, read: true }));
		this.unread = 0;
		let failure: { error: unknown } | null = null;
		try {
			await markAllReadIn();
		} catch (error) {
			failure = { error };
		} finally {
			this.#marking--;
		}
		await this.load();
		if (failure) throw failure.error;
	};

	/** Opens a notification's target and marks it read in the background. */
	open = async (n: InboxItem): Promise<void> => {
		this.markRead(n).catch((e) => console.warn('montada: could not mark read', e));
		const path = notificationPath(n);
		if (path) await goto(href(path as `/${string}`));
	};

	/** Flips one listed item and the count; false when it was not listed or already so. */
	#setRead(shortname: string, read: boolean): boolean {
		let changed = false;
		this.#all = this.#all.map((i) => {
			if (i.shortname !== shortname || i.read === read) return i;
			changed = true;
			return { ...i, read };
		});
		if (changed) this.unread = Math.max(0, this.unread + (read ? -1 : 1));
		return changed;
	}

	#onEvent = (e: LiveEvent): void => {
		const user = this.#user;
		if (!user || e.subpath !== inboxPath(user)) return;
		if (e.action_type === 'create' && e.shortname) this.#fresh.add(e.shortname);
		if (this.#marking || this.#timer) return; // markAllRead loads once when it is done
		this.#timer = setTimeout(() => {
			this.#timer = null;
			void this.load();
		}, RELOAD_MS);
	};

	/** Refreshes what the live-arrived notifications point at (each post once, junk targets skipped). */
	#refreshTargets(items: InboxItem[]): void {
		if (!this.#fresh.size) return;
		const paths: string[] = [];
		for (const n of items) {
			if (!this.#fresh.has(n.shortname)) continue;
			if (!n.target.shortname || !parsePostSubpath(n.target.subpath)) continue;
			const p = repliesSubpath(n.target); // the post and everything below it
			if (!paths.includes(p)) paths.push(p);
		}
		for (const p of paths) invalidate(p);
	}

	#toastFresh(items: InboxItem[]): void {
		if (!this.#fresh.size) return;
		const fresh = items.filter((n) => this.#fresh.has(n.shortname) && !n.read);
		this.#fresh.clear();
		for (const n of fresh.slice(0, MAX_TOASTS)) void this.#toast(n);
	}

	async #toast(n: InboxItem): Promise<void> {
		const profile = await getProfile(n.actor).catch(() => null);
		const t = get(_);
		// The isolates keep a right-to-left name from reordering the sentence around it.
		const actor = `${FSI}${profile?.displayname || n.actor}${PDI}`;
		const path = notificationPath(n);
		toast(t('engage.toast_line', { values: { actor, action: t(notificationPhraseKey(n)) } }), {
			description: n.excerpt || undefined,
			action: path ? { label: t('engage.view'), onClick: () => void this.open(n) } : undefined
		});
	}

	#reset(user: string | null): void {
		this.#user = user;
		this.#seq++;
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
		this.#fresh.clear();
		this.#all = [];
		this.unread = 0;
		this.loading = false;
		this.loaded = false;
		this.error = null;
		this.hasMore = false;
	}
}

export const notifications = new Notifications();
