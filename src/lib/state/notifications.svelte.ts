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
import {
	DEFAULT_NOTIFY_PREFS,
	hidesByPrefs,
	hidesNothing,
	inboxClauses,
	type NotifyPrefs
} from '$lib/model/notifyPrefs';
import { getConfig } from '$lib/config';
import { getProfile } from '$lib/forum/profiles';
import { isServiceAccount } from '$lib/model/names';
import { inboxPath, parsePostSubpath, repliesSubpath } from '$lib/model/paths';
import type { ForumNotification, MuteList } from '$lib/model/types';
import { href } from '$lib/nav';
import { invalidate } from './cache.svelte';
import { live, type LiveEvent } from './live.svelte';
import { mutes } from './mutes.svelte';
import { notifyPrefs } from './notifyPrefs.svelte';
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
export function notificationPhraseKey(n: Pick<InboxItem, 'kind' | 'action' | 'via'>): string {
	// staff marked the member's thread a duplicate (round 3): its words live with that feature
	if (n.kind === 'duplicate') return 'duplicates.notif_duplicate';
	// a new thread where the member follows (round 2): its words live with that feature
	if (n.kind === 'follow_thread')
		return n.via ? `followtopics.notif_follow_thread_${n.via}` : 'followtopics.notif_follow_thread';
	// a new thread matching a saved search (round 3): likewise
	if (n.kind === 'follow_search') return 'searchalerts.notif_follow_search';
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
 * What the bell leaves out of `m` and `p`: an alert the mutes hide (an ignored actor, a muted
 * category), or one of a group the notification settings switch off; never a moderation notice.
 * Null when nothing is left out.
 */
export function inboxHider(
	m: MuteList,
	p: NotifyPrefs
): ((n: Pick<InboxItem, 'kind' | 'action' | 'actor' | 'target'>) => boolean) | null {
	const noMutes = isMuteEmpty(m);
	const noPrefs = hidesNothing(p);
	if (noMutes && noPrefs) return null;
	return (n) => (!noMutes && hidesAlert(m, n)) || (!noPrefs && hidesByPrefs(p, n));
}

/**
 * What the phrase of notificationPhraseKey fills in: a search alert's words, isolated (they may
 * run either way, within a sentence of either direction). Undefined when it takes nothing.
 */
export function notificationPhraseValues(
	n: Pick<InboxItem, 'kind' | 'query'>
): { values: Record<string, string> } | undefined {
	if (n.kind !== 'follow_search') return undefined;
	return { values: { query: `${FSI}${n.query ?? ''}${PDI}` } };
}

/**
 * The signed-in user's inbox: newest notifications first, the unread count, and live updates.
 * `NotificationBell` calls `watch(me)` while it is mounted; that loads the inbox and follows
 * creates under `inboxPath(me)` (bump + toast). The inbox is the only channel the live socket
 * hears (see live.svelte.ts), so a notification that arrives live also refreshes the post it
 * points at: the author sees a reply, a lock or an accepted answer without a reload.
 * `items` is an immutable snapshot. It leaves out the alerts the member's mutes hide (an ignored
 * actor, a muted category) and those of the groups their notification settings switch off (never
 * moderation alerts), and so do `unread` and the toasts; paging counts every alert read.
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
	#offPrefs: (() => void) | null = null;
	/** The clauses the last load read the inbox with (its switched-off groups): "Load more" reads on with them. */
	#search = '';
	// markAllRead runs in progress: their own inbox events are not reloaded (they load at the end)
	#marking = 0;
	// Shortnames created live, waiting for the next load to toast them (bookkeeping only).
	#fresh = new Set<string>();

	/** What the member's mutes and notification settings leave out now (null: nothing). */
	#hider() {
		return inboxHider(mutes.list ?? NO_MUTES, notifyPrefs.prefs ?? DEFAULT_NOTIFY_PREFS);
	}

	/** The alerts shown: what the member's mutes and notification settings leave of those read. */
	get items(): InboxItem[] {
		const hide = this.#hider();
		return hide ? this.#all.filter((n) => !hide(n)) : this.#all;
	}

	/** Follows `user`'s inbox until the returned function is called (reference counted). */
	watch = (user: string): (() => void) => {
		if (this.#user !== user) this.#reset(user);
		this.#watchers++;
		this.#off ??= live.on(this.#onEvent);
		// a changed mute list, or switched groups, change what counts as unread
		this.#offMutes ??= mutes.onChange(() => void this.load());
		this.#offPrefs ??= notifyPrefs.onChange(() => void this.load());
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
			this.#offPrefs?.();
			this.#offPrefs = null;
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
			const prefs = notifyPrefs.load(user);
			const hider = Promise.all([mutes.load(user), prefs]).then(([m, p]) => inboxHider(m, p));
			// the switched-off groups are left out in dmart too: the count and the pages hold only
			// what shows, however many hidden alerts pile up unread
			const search = await prefs.then(inboxClauses);
			const [items, unread, hide] = await Promise.all([
				listMyNotifications(search ? { limit, search } : { limit }),
				hider.then((h) =>
					search ? countUnread(h ?? undefined, search) : countUnread(h ?? undefined)
				),
				hider
			]);
			if (seq !== this.#seq) return;
			this.#search = search;
			this.#all = items;
			this.unread = unread;
			this.hasMore = items.length >= limit;
			this.error = null;
			this.loaded = true;
			this.#refreshTargets(items);
			this.#toastFresh(hide ? items.filter((n) => !hide(n)) : items);
		} catch (e) {
			if (seq === this.#seq) this.error = e instanceof Error ? e : new Error(String(e));
		} finally {
			if (seq === this.#seq) this.loading = false;
		}
	};

	/**
	 * Appends the next page, and the ones after it while the mutes and the notification settings
	 * hide all they bring (at most MORE_PAGES in one go). Rejects on failure.
	 */
	more = async (): Promise<void> => {
		const user = this.#user;
		if (!user || this.loading) return;
		const seq = this.#seq;
		this.loading = true;
		try {
			for (let i = 0; i < MORE_PAGES; i++) {
				const search = this.#search;
				const page = await listMyNotifications({
					offset: this.#all.length,
					limit: PAGE,
					...(search ? { search } : {})
				});
				if (seq !== this.#seq || user !== this.#user) return;
				const have = new Set(this.#all.map((n) => n.shortname));
				const fresh = page.filter((n) => !have.has(n.shortname));
				this.#all = [...this.#all, ...fresh];
				this.hasMore = page.length >= PAGE;
				const hide = this.#hider();
				if (!this.hasMore || fresh.some((n) => !hide?.(n))) break;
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
		const t = get(_);
		// the forum's own service accounts (the scheduler) are no member: they read as the forum
		let space = '';
		try {
			space = getConfig().space;
		} catch {
			// no config (never in the app): no service account to tell apart
		}
		const system = space !== '' && isServiceAccount(n.actor, space);
		const profile = system ? null : await getProfile(n.actor).catch(() => null);
		const name = system ? t('scheduled.system_actor') : profile?.displayname || n.actor;
		// The isolates keep a right-to-left name from reordering the sentence around it.
		const actor = `${FSI}${name}${PDI}`;
		const path = notificationPath(n);
		const action = t(notificationPhraseKey(n), notificationPhraseValues(n));
		toast(t('engage.toast_line', { values: { actor, action } }), {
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
		this.#search = '';
		this.unread = 0;
		this.loading = false;
		this.loaded = false;
		this.error = null;
		this.hasMore = false;
	}
}

export const notifications = new Notifications();
