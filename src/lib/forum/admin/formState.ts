// Whether a back-office form page may be left without asking: its draft compared with what it
// started from, and a tier move still running. Pure; leaveGuard.svelte.ts does the asking.

const isPlain = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === 'object' && !Array.isArray(v);

function canonical(v: unknown): unknown {
	if (Array.isArray(v)) return v.map(canonical);
	if (!isPlain(v)) return v;
	const out: Record<string, unknown> = {};
	for (const k of Object.keys(v).sort()) {
		const x = v[k];
		if (x === undefined || x === '') continue;
		out[k] = canonical(x);
	}
	return out;
}

/**
 * A form value as text for comparing: object keys in order, and a property that is empty ('')
 * the same as one that is missing (a cleared input leaves `{ en: '' }` where `{}` was). Arrays
 * keep their order.
 */
export function formText(v: unknown): string {
	return JSON.stringify(canonical(v)) ?? '';
}

/** What leaving the page now would lose: a running tier move, unsaved edits, or nothing. */
export type LeaveReason = 'moving' | 'unsaved' | null;

/**
 * Why to ask before leaving: a running move always (leaving the tab stops it), unsaved edits
 * unless the form was just saved (or the item deleted) and the page is on its way out.
 */
export function leaveReason(s: { dirty: boolean; moving: boolean; done: boolean }): LeaveReason {
	if (s.moving) return 'moving';
	if (s.done) return null;
	return s.dirty ? 'unsaved' : null;
}
