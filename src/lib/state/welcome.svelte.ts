/*
 * The welcome checklist's record in this browser, per account (model/welcome.ts): whether the
 * member opened the Rules page, a post of theirs was seen, they hid the card, or it was done. One
 * localStorage entry each, read reactively: a write here, or in another tab of this browser,
 * shows at once. Without storage (a private window) the record lasts for this page only.
 */
import { parseWelcomeRecord, withMarks, type WelcomeRecord } from '$lib/model/welcome';

const PREFIX = 'montada.welcome.';
const keyOf = (user: string) => PREFIX + user;

/** Bumped by every write here and by another tab's (the storage event). */
let version = $state(0);
let listening = false;
/** Marks storage refused, per account: kept for this page. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read through `version`
const unstored = new Map<string, WelcomeRecord>();

function listen(): void {
	if (listening || typeof window === 'undefined') return;
	listening = true;
	window.addEventListener('storage', (e) => {
		if (e.key === null || e.key.startsWith(PREFIX)) version++;
	});
}

function stored(user: string): WelcomeRecord {
	let r: WelcomeRecord = {};
	try {
		r = parseWelcomeRecord(localStorage.getItem(keyOf(user)));
	} catch {
		// no storage
	}
	const here = unstored.get(user);
	return here ? withMarks(r, here) : r;
}

/** `user`'s record in this browser (reactive). */
export function welcomeRecord(user: string): WelcomeRecord {
	listen();
	void version;
	return stored(user);
}

/** Adds `marks` to `user`'s record in this browser (never from inside a $derived). */
export function markWelcome(user: string, marks: WelcomeRecord): void {
	const before = stored(user);
	const after = withMarks(before, marks);
	if (after === before) return;
	try {
		localStorage.setItem(keyOf(user), JSON.stringify(after));
	} catch {
		unstored.set(user, withMarks(unstored.get(user) ?? {}, marks));
	}
	version++;
}
