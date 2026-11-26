/*
 * Time bounds for dmart queries. csdmart stamps entries with the host's local clock and reads a
 * naive bound (`from_date`, `to_date`, or a `YYYY-MM-DDTHH:mm:ss` value in a search range) in the
 * host's time zone, so a bound built from the browser's clock is right only when the reader and
 * the server share a zone. An all-digit bound is epoch milliseconds, which dmart turns into an
 * instant itself (`to_timestamp`): use these for every window measured from "now".
 */

/** The upper bound that means "no upper end": the last second of 2999 (UTC), in epoch ms. */
export const FAR_FUTURE_MS = 32_503_679_999_000;

/**
 * A `search` term keeping `field` within [from, to] (both inclusive) as absolute instants; no
 * `to` means no upper end. Combine it with the rest of a search by a space (dmart ANDs terms).
 */
export function dateRange(field: 'created_at' | 'updated_at', from: Date, to?: Date): string {
	return `@${field}:[${from.getTime()} ${to ? to.getTime() : FAR_FUTURE_MS}]`;
}
