import { SEEN_EVERY_MS, arrive, parseVisit, visitKey, type Visit } from '$lib/forum/visits';

/*
 * The signed-in member's visit (round 3, What you missed; forum/visits.ts has the rules): the root
 * layout syncs it with the member, each tab then refreshes the shared record every SEEN_EVERY_MS
 * while it is in view and when it is shown again, and follows the other tabs' writes. A tab in the
 * background keeps nothing going: back in view after the gap, it starts a new visit. Only
 * members: a visitor (or an account without a forum role) has none. Without localStorage each tab
 * keeps its own record, which never has a last visit.
 */

function read(user: string): Visit | null {
	try {
		return parseVisit(localStorage.getItem(visitKey(user)));
	} catch {
		return null;
	}
}

function write(user: string, v: Visit): void {
	try {
		localStorage.setItem(visitKey(user), JSON.stringify(v));
	} catch {
		// private mode: this tab keeps its own
	}
}

/** Whether two records mean the same to the pages (seenAt alone moving changes nothing shown). */
const same = (a: Visit | null, b: Visit | null) =>
	a === b ||
	(!!a &&
		!!b &&
		a.visitStart === b.visitStart &&
		a.lastVisit === b.lastVisit &&
		a.dismissed === b.dismissed);

export class Visits {
	/** The member's visit; null for a visitor, or until the root layout synced it. */
	current = $state.raw<Visit | null>(null);
	// bookkeeping, not reactive state
	#user: string | null = null;
	/** This tab's copy, seenAt included (`current` moves only when something shown changes). */
	#mine: Visit | null = null;
	#stop: (() => void) | null = null;

	#set(v: Visit | null): void {
		this.#mine = v;
		if (!same(this.current, v)) this.current = v;
	}

	/** Seen now: the shared record moved on (or a new visit started) and kept here. */
	#seen = (): void => {
		const user = this.#user;
		if (!user) return;
		const next = arrive(read(user) ?? this.#mine, Date.now());
		write(user, next);
		this.#set(next);
	};

	/** Starts (or stops) following `user`'s visits: the signed-in member, or null. */
	sync(user: string | null): void {
		if (user === this.#user) return;
		this.#stop?.();
		this.#stop = null;
		this.#user = user;
		this.#mine = null;
		if (!user || typeof window === 'undefined') {
			this.#set(null);
			return;
		}
		this.#seen();
		// Only a tab in view keeps the visit going: a tab left in the background ends it, and
		// showing the tab again after the gap starts the next one.
		const shown = () => {
			if (document.visibilityState === 'visible') this.#seen();
		};
		const id = setInterval(shown, SEEN_EVERY_MS);
		const other = (e: StorageEvent) => {
			if (e.key !== visitKey(user)) return;
			const v = parseVisit(e.newValue);
			if (v) this.#set(v);
		};
		document.addEventListener('visibilitychange', shown);
		window.addEventListener('storage', other);
		this.#stop = () => {
			clearInterval(id);
			document.removeEventListener('visibilitychange', shown);
			window.removeEventListener('storage', other);
		};
	}

	/** Hides the home banner for the rest of this visit (in every tab). */
	dismiss(): void {
		const user = this.#user;
		const v = user ? (read(user) ?? this.#mine) : null;
		if (!user || !v || v.dismissed) return;
		const next = { ...v, dismissed: true };
		write(user, next);
		this.#set(next);
	}
}

export const visits = new Visits();
