import {
	HEARTBEAT_MS,
	ONLINE_KEY,
	REFOCUS_MIN_MS,
	removePresence,
	removePresenceOnUnload,
	startPresence,
	touchPresence
} from '$lib/forum/presence';
import { forgetProfile, getProfile } from '$lib/forum/profiles';
import { refetchNow } from './cache.svelte';

/**
 * What the root layout wants right now; plain values, so this module imports no other store (only
 * the cache, to re-read the online list after its own writes).
 */
export interface PresenceWant {
	user: string | null;
	enabled: boolean;
	/** false = the member hid themself; null = the profile is not loaded yet (never removes). */
	shown: boolean | null;
}

/** A tick skips its write when any tab wrote this recently (the interval jitters a little). */
const SLACK_MS = 15_000;

/**
 * After a tab of this browser closed (its pagehide sent a delete), a tab still open touches its
 * record once this much later: if the delete landed after its own write, the touch finds the
 * record gone and the usual gone path starts it again.
 */
export const CLOSE_SETTLE_MS = 3_000;

/** A close marker this recent is still worth confirming when a start lands (a reload). */
const CLOSE_RECENT_MS = 10_000;

/**
 * The shared value: the time of the last write (`<ms>`), or `closed:<ms>` once a closing tab
 * deleted the record.
 */
const key = (user: string) => `montada:presence:${user}`;
const CLOSED = 'closed:';

function shared(user: string): string | null {
	try {
		return localStorage.getItem(key(user));
	} catch {
		return null;
	}
}

function setShared(user: string, value: string): void {
	try {
		localStorage.setItem(key(user), value);
	} catch {
		// private mode: the tabs just stop sharing their writes
	}
}

/** The time of the last write by any tab; 0 (no recent write) after a close. */
function lastWrite(user: string): number {
	const v = shared(user);
	if (!v || v.startsWith(CLOSED)) return 0;
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
}

/** Whether a tab closed (and deleted the record) within CLOSE_RECENT_MS. */
function recentClose(user: string): boolean {
	const v = shared(user);
	if (!v?.startsWith(CLOSED)) return false;
	const t = Number(v.slice(CLOSED.length));
	return Number.isFinite(t) && Date.now() - t < CLOSE_RECENT_MS;
}

const markWrite = (user: string) => setShared(user, String(Date.now()));
const markClosed = (user: string) => setShared(user, `${CLOSED}${Date.now()}`);

/**
 * idle: not started; gone: the record was removed elsewhere or is not known to be there (a start
 * failed, or the page hid during it), or sign-out is in progress (halt). A gone tab writes nothing
 * until a fresh profile read finds the member still shown (then it starts again), or the member
 * hides themself, changes or signs out. Only a sync from idle starts without that read: its want
 * comes from the profile the session read on page load.
 */
type State = 'idle' | 'starting' | 'running' | 'gone';

/**
 * Keeps the signed-in member's presence record fresh while the forum is open: one write on start,
 * then one per HEARTBEAT_MS while the tab is visible, plus one on refocus after a long absence.
 * Tabs share the time of the last write through localStorage so they do not multiply writes.
 * A failed start is retried after a fresh profile read, REFOCUS_MIN_MS later while the tab is
 * visible or on a refocus after that, never from a sync (its want may be stale by then). After its
 * own start or removal it re-reads the online list (when this tab has one), so the member sees
 * themself appear or go at once.
 *
 * Closing the tab (pagehide) deletes the record, so it leaves no "last seen" time behind; only a
 * crash leaves one, which drops out of the online window as before. As other tabs of the browser
 * (or this tab, reloaded) may still be open, the close is shared (`closed:<ms>`): a start that
 * found the record after a recent close, a tick that touched after one, and a visible running tab
 * that hears of one, touch once CLOSE_SETTLE_MS later and take the gone path when the delete
 * landed after their write.
 */
export class Presence {
	#user: string | null = null;
	#state: State = 'idle';
	/** No re-read on a visible moment before this (the back-off after a failed start). */
	#retryAt = 0;
	#timer: ReturnType<typeof setInterval> | null = null;
	#retry: ReturnType<typeof setTimeout> | null = null;
	#confirm: ReturnType<typeof setTimeout> | null = null;
	#gen = 0;
	// Not reactive state: only this controller reads it.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#removed = new Set<string>();

	/** Brings the controller in line with `want`; cheap to call on every state change. */
	sync = (want: PresenceWant): void => {
		const { user, enabled, shown } = want;
		if (user && enabled && shown) {
			if (this.#user !== user) this.stop(); // a new user clears any 'gone'
			if (this.#state === 'idle') this.#begin(user);
			return;
		}
		// Off or hidden. A removed record stays 'gone' for the same user until they hide
		// themself, change or sign out, so a stale tab cannot re-create it by toggling.
		if (this.#state === 'gone' && user === this.#user && shown !== false) this.#teardown();
		else this.stop();
		if (user && enabled && shown === false && !this.#removed.has(user)) {
			this.#removed.add(user);
			removePresence(user).then(
				() => refetchNow(ONLINE_KEY),
				(e) => console.warn('montada: presence', e)
			);
		}
	};

	/** Stops writing and forgets the user; a write still in flight is ignored when it lands. */
	stop = (): void => {
		this.#teardown();
		this.#user = null;
		this.#state = 'idle';
		this.#retryAt = 0;
	};

	/** Stops and refuses to start again for `user` until the user changes (sign-out in progress). */
	halt = (user: string): void => {
		this.#teardown();
		this.#user = user;
		this.#state = 'gone';
	};

	#teardown(): void {
		this.#gen++;
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
		if (this.#retry) clearTimeout(this.#retry);
		this.#retry = null;
		if (this.#confirm) clearTimeout(this.#confirm);
		this.#confirm = null;
		document.removeEventListener('visibilitychange', this.#onVisible);
		document.removeEventListener('visibilitychange', this.#onVisibleGone);
		window.removeEventListener('pagehide', this.#onPageHide);
		window.removeEventListener('storage', this.#onStorage);
		if (this.#state !== 'gone') this.#state = 'idle';
	}

	#begin(user: string): void {
		this.#teardown();
		this.#user = user;
		this.#state = 'starting';
		this.#removed.delete(user); // shown again: hiding later removes again
		const gen = this.#gen;
		document.addEventListener('visibilitychange', this.#onVisible);
		window.addEventListener('pagehide', this.#onPageHide);
		window.addEventListener('storage', this.#onStorage);
		const before = shared(user);
		startPresence(user).then(
			(how) => {
				if (gen !== this.#gen) return;
				this.#state = 'running';
				// Read before this write replaces the marker. A start that had to create the record
				// found it deleted, so the close before it has landed; unless another tab closed while
				// it was in flight (the shared value moved): that delete may land after the create.
				const closed = recentClose(user) && (how === 'updated' || shared(user) !== before);
				markWrite(user);
				this.#timer = setInterval(() => this.#tick(gen, HEARTBEAT_MS - SLACK_MS), HEARTBEAT_MS);
				if (closed) this.#confirmLater(gen);
				refetchNow(ONLINE_KEY);
			},
			(e) => {
				if (gen !== this.#gen) return;
				console.warn('montada: presence', e);
				// Not again from this tab's want, which may be stale by then: after a fresh profile
				// read, no sooner than REFOCUS_MIN_MS from now.
				this.#awaitRead(Date.now() + REFOCUS_MIN_MS);
			}
		);
	}

	#onVisible = (): void => {
		if (document.visibilityState === 'visible') this.#tick(this.#gen, REFOCUS_MIN_MS);
	};

	/**
	 * The tab is closing, reloading or going into the back/forward cache: delete the record and tell
	 * the other tabs. A running tab stays running: restored from the cache, it finds the marker on
	 * its next visible tick (no recent write), touches, and takes the gone path. A start still in
	 * flight is dropped instead (its answer, and maybe its write, come after this delete): a
	 * restored page writes nothing until a fresh profile read on its next visible moment finds the
	 * member still shown (they may have hidden themself meanwhile).
	 */
	#onPageHide = (): void => {
		const user = this.#user;
		if (!user || (this.#state !== 'starting' && this.#state !== 'running')) return;
		removePresenceOnUnload(user);
		markClosed(user);
		if (this.#state === 'starting') this.#awaitRead(0);
	};

	/** Another tab of this browser closed: a visible running tab confirms its record survived. */
	#onStorage = (e: StorageEvent): void => {
		const user = this.#user;
		if (!user || e.key !== key(user) || !e.newValue?.startsWith(CLOSED)) return;
		if (this.#state !== 'running' || document.visibilityState !== 'visible') return;
		this.#confirmLater(this.#gen);
	};

	/** One touch CLOSE_SETTLE_MS from now (a later close moves it), once the delete has landed. */
	#confirmLater(gen: number): void {
		if (this.#confirm) clearTimeout(this.#confirm);
		this.#confirm = setTimeout(() => {
			this.#confirm = null;
			const user = this.#user;
			if (!user || gen !== this.#gen || this.#state !== 'running') return;
			this.#touch(user, gen);
		}, CLOSE_SETTLE_MS);
	}

	/**
	 * The record is gone: a tab of this browser closed, the member hid themself elsewhere, or signed
	 * out on another device. A fresh profile read tells which; only a member still shown starts
	 * again. A read that fails is tried again (#rereadLater): a gone tab is never left offline for
	 * want of one answer.
	 */
	#gone(user: string): void {
		this.#teardown();
		this.#state = 'gone';
		this.#reread(user, this.#gen);
	}

	#reread(user: string, gen: number): void {
		forgetProfile(user);
		getProfile(user).then(
			(profile) => {
				if (gen !== this.#gen || !profile || profile.show_online === false) return;
				this.#state = 'idle';
				this.#begin(user);
			},
			(e) => {
				if (gen !== this.#gen) return;
				console.warn('montada: presence', e);
				this.#rereadLater(gen);
			}
		);
	}

	/**
	 * Writes nothing more until a fresh profile read finds the member shown: the record is not
	 * known to be there, and this tab's want may be stale. The read comes as #rereadLater says, not
	 * before `notBefore`.
	 */
	#awaitRead(notBefore: number): void {
		this.#teardown();
		this.#state = 'gone';
		this.#rereadLater(this.#gen, notBefore);
	}

	/**
	 * Reads the profile again on the next visible moment, or REFOCUS_MIN_MS from now if the tab is
	 * visible then, whichever comes first; a hidden tab waits for the visible moment. A visible
	 * moment before `notBefore` (the back-off after a failed start) does not count.
	 */
	#rereadLater(gen: number, notBefore = 0): void {
		this.#retryAt = notBefore;
		document.addEventListener('visibilitychange', this.#onVisibleGone);
		this.#retry = setTimeout(() => {
			this.#retry = null;
			if (document.visibilityState === 'visible') this.#rereadNow(gen);
		}, REFOCUS_MIN_MS);
	}

	#onVisibleGone = (): void => {
		if (document.visibilityState !== 'visible' || Date.now() < this.#retryAt) return;
		this.#rereadNow(this.#gen);
	};

	/** Disarms both triggers, so only one read is in flight, and reads. */
	#rereadNow(gen: number): void {
		const user = this.#user;
		if (!user || gen !== this.#gen || this.#state !== 'gone') return;
		if (this.#retry) clearTimeout(this.#retry);
		this.#retry = null;
		document.removeEventListener('visibilitychange', this.#onVisibleGone);
		this.#reread(user, gen);
	}

	#tick(gen: number, minAge: number): void {
		const user = this.#user;
		if (!user || gen !== this.#gen || this.#state !== 'running') return;
		if (document.visibilityState !== 'visible') return;
		if (Date.now() - lastWrite(user) < minAge) return;
		this.#touch(user, gen, true);
	}

	/**
	 * Touches the record; it's gone when the touch says so. `settle`: a tick's touch, which may land
	 * before a closing tab's delete; after a recent close it is confirmed once more.
	 */
	#touch(user: string, gen: number, settle = false): void {
		touchPresence(user).then(
			(ok) => {
				if (gen !== this.#gen) return;
				if (!ok) {
					this.#gone(user);
					return;
				}
				const closed = settle && recentClose(user); // before this write replaces the marker
				markWrite(user);
				if (closed) this.#confirmLater(gen);
			},
			(e) => {
				if (gen === this.#gen) console.warn('montada: presence', e);
			}
		);
	}
}

export const presence = new Presence();
