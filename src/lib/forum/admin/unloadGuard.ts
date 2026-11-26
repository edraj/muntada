// "Leave site?" while a long staff write runs in this tab: a category tier move or a thread
// move stops when the tab closes or reloads, and only a resume finishes it (review C-I5,
// C-M8). A back-office form with unsaved edits holds it too (leaveGuard.svelte.ts). Each
// holder uses its own id; the prompt stays up while any of them holds it.

const holders = new Set<string>();

function ask(e: BeforeUnloadEvent): void {
	e.preventDefault();
	// older browsers show the prompt only when returnValue is set
	e.returnValue = '';
}

export function holdUnload(id: string): void {
	if (typeof window === 'undefined') return;
	if (holders.size === 0) window.addEventListener('beforeunload', ask);
	holders.add(id);
}

export function releaseUnload(id: string): void {
	if (!holders.delete(id) || holders.size > 0 || typeof window === 'undefined') return;
	window.removeEventListener('beforeunload', ask);
}
