import { SvelteMap } from 'svelte/reactivity';
import { isShortname } from '$lib/model/paths';
import { PROFILE_MEMO_MAX, PROFILE_TTL_MS } from './profiles';

/*
 * A per-user number a page reads for every person it shows at once (their posts, their accepted
 * answers), held like the profiles they sit beside: PROFILE_TTL_MS fresh, PROFILE_MEMO_MAX people
 * at most, reactive, so a name shows its number as soon as it arrives.
 */

export interface CountCache {
	/**
	 * Reads, with one call of `read`, the listed users that aren't held for `key` (what they were
	 * counted over, e.g. the reader's scopes) or have expired: a page calls it with the people it
	 * is about to show. The numbers held stay readable until the new ones arrive. Never rejects:
	 * a failure is logged and the next call asks again (with `fallback`, its numbers are held
	 * meanwhile for the users with none read before).
	 */
	prime(users: string[], key: string, read: (due: string[]) => Promise<Map<string, number>>): void;
	/** The user's number as last read by prime, or undefined (not read yet). */
	get(user: string): number | undefined;
	/** Drops every held number, so the next prime reads them all again. */
	forget(): void;
}

interface Slot {
	/** When the number was asked for (Date.now()); past PROFILE_TTL_MS it is read again. */
	at: number;
	/** What it was counted over. */
	key: string;
}

/**
 * A new cache. `what` names the number in the warning a failed read logs; `fallback` (optional)
 * gives the numbers to hold for the users of a failed read who have none read before.
 */
export function countCache(
	what: string,
	fallback?: (due: string[]) => Map<string, number>
): CountCache {
	/** Per user, oldest first (a new read moves the user last). */
	const slots = new Map<string, Slot>();
	const counts = new SvelteMap<string, number>();

	const fresh = (user: string, key: string): boolean => {
		const s = slots.get(user);
		return !!s && s.key === key && Date.now() - s.at < PROFILE_TTL_MS;
	};

	function remember(user: string, slot: Slot): void {
		slots.delete(user);
		slots.set(user, slot);
		while (slots.size > PROFILE_MEMO_MAX) {
			const oldest = slots.keys().next().value as string;
			slots.delete(oldest);
			counts.delete(oldest);
		}
	}

	return {
		prime(users, key, read) {
			const due = [...new Set(users)].filter((u) => isShortname(u) && !fresh(u, key));
			if (!due.length) return;
			const slot: Slot = { at: Date.now(), key };
			for (const u of due) remember(u, slot);
			void read(due).then(
				(m) => {
					for (const [u, n] of m) if (slots.get(u) === slot) counts.set(u, n);
				},
				(e) => {
					console.warn(`montada: could not ${what}`, e);
					const held = fallback?.(due);
					for (const u of due) {
						if (slots.get(u) !== slot) continue;
						slots.delete(u);
						// a number read before stays: the fallback only fills in one never read
						const n = held?.get(u);
						if (n !== undefined && !counts.has(u)) counts.set(u, n);
					}
				}
			);
		},
		get: (user) => counts.get(user),
		forget() {
			slots.clear();
			counts.clear();
		}
	};
}
