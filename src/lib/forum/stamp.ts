/**
 * A dmart timestamp to the microsecond ('YYYY-MM-DDTHH:MM:SS.ffffff', the local wall-clock time
 * dmart gives), or null. It sorts as text, `@created_at:` matches it exactly, and it is the same
 * for an aggregation's `max(created_at)` and the record that holds it. A zone suffix is dropped:
 * the column holds the wall-clock time, which is what a search compares.
 */
export function stamp(v: unknown): string | null {
	if (typeof v !== 'string') return null;
	const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?/.exec(v);
	return m ? `${m[1]}T${m[2]}.${(m[3] ?? '').padEnd(6, '0')}` : null;
}
