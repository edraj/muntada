// The rules behind a group's member picker (MemberPicker.svelte): what a member's row notes,
// adding and removing members with the page and the focus that follow, and the people search
// that answers only its latest term. Pure, apart from latestSearch's timer.
import { PAGE_SIZE, pageCount, pageOfIndex, pageSlice } from '$lib/pagination';

/** The i18n key of a member row's note. */
export type MemberNote =
	| 'membertags.group_member_unknown'
	| 'membertags.role_not_changed_self'
	| 'membertags.role_not_changed_foreign';

/**
 * What a member's row notes: that they are no longer a forum account (`known` false, once the
 * accounts were `read`: before that, or when the read failed, nothing), or, in a Moderator
 * group, that the group won't change their role (`block`: manageBlock's answer for the account,
 * as on the Users page). Nothing in a group without a role.
 */
export function memberNote(s: {
	known: boolean;
	read: boolean;
	role: 'moderator' | null;
	block: 'self' | 'foreign' | null;
}): MemberNote | null {
	if (!s.known) return s.read ? 'membertags.group_member_unknown' : null;
	if (s.role !== 'moderator' || !s.block) return null;
	return `membertags.role_not_changed_${s.block}`;
}

/**
 * `user` added at the end of `members`, with the page that now shows them; null when they are
 * in the group already (nothing changes).
 */
export function addMember(
	members: readonly string[],
	user: string,
	size: number = PAGE_SIZE
): { members: string[]; page: number } | null {
	if (members.includes(user)) return null;
	const next = [...members, user];
	return { members: next, page: pageOfIndex(next.length - 1, size) };
}

/**
 * `user` taken out of `members` while page `current` is shown: the page to show then (the same
 * one, or the one before when it emptied), and the position on it of the Remove button that
 * gets the focus: the member who took the removed one's place, else the one before. `focus` is
 * null when no member is left (the search box gets the focus). Null when `user` isn't a member.
 */
export function removeMember(
	members: readonly string[],
	user: string,
	current: number,
	size: number = PAGE_SIZE
): { members: string[]; page: number; focus: number | null } | null {
	const at = members.indexOf(user);
	if (at < 0) return null;
	const next = members.filter((m) => m !== user);
	const page = Math.min(current, pageCount(next.length, size));
	if (!next.length) return { members: next, page, focus: null };
	const shown = pageSlice(next, page, size).length;
	const onPage = page === current ? at - (current - 1) * size : shown - 1;
	return { members: next, page, focus: Math.min(onPage, shown - 1) };
}

/**
 * After `added` was added from the search results: the next result after it that is still to
 * add (its Add button gets the focus), or null when there is none (the search box gets it).
 */
export function nextToAdd(
	results: readonly string[],
	members: readonly string[],
	added: string
): string | null {
	const from = results.indexOf(added);
	return results.slice(from + 1).find((u) => !members.includes(u)) ?? null;
}

/** What latestSearch hands an answer to. */
export interface SearchHandlers<T> {
	done: (result: T) => void;
	failed: (e: unknown) => void;
}

/**
 * A search run once typing pauses (`delay` ms after the last `ask`), which hands back only the
 * answer to the latest term: an answer to a term typed over, or to one cancelled (an emptied
 * box, a page left), is dropped, whether it arrives in order or late.
 */
export function latestSearch<T>(find: (term: string) => Promise<T>, delay = 300) {
	let seq = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;

	function cancel(): void {
		seq++;
		if (timer) clearTimeout(timer);
		timer = null;
	}

	return {
		/** Searches `term` after `wait` ms (0: at once, for Try again), replacing any earlier ask. */
		ask(term: string, on: SearchHandlers<T>, wait = delay): void {
			cancel();
			const mine = seq;
			timer = setTimeout(async () => {
				timer = null;
				try {
					const result = await find(term);
					if (mine === seq) on.done(result);
				} catch (e) {
					if (mine === seq) on.failed(e);
				}
			}, wait);
		},
		cancel
	};
}
