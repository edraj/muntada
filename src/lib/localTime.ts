/*
 * `<input type="datetime-local">` values (the reader's wall-clock time, no zone) to and from
 * epoch milliseconds, for the forms that store instants (the announcement's end, an event's
 * start and end).
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Epoch ms as a datetime-local value in the browser's zone (minutes); '' for none. */
export function toLocalInput(ms: number | null | undefined): string {
	if (ms === null || ms === undefined || !Number.isFinite(ms)) return '';
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A datetime-local value (read in the browser's zone) as epoch ms; null when empty or invalid. */
export function fromLocalInput(v: string): number | null {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v.trim())) return null;
	const t = new Date(v.trim()).getTime();
	return Number.isFinite(t) ? t : null;
}
