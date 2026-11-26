/** The id of the readable copy of a page the snapshot generator serves (scripts/seo). */
export const SNAPSHOT_ID = 'seo-snapshot';

/**
 * Drops a served snapshot: its readable copy of the page and the head tags it added (each
 * `data-seo`). The root layout calls it as the app starts, before it draws the page and its own
 * head, so people and crawlers that run the app get the app's page alone, with one title,
 * description, canonical URL and JSON-LD.
 */
export function removeSnapshot(doc: Document): void {
	doc.getElementById(SNAPSHOT_ID)?.remove();
	for (const el of Array.from(doc.querySelectorAll('[data-seo]'))) el.remove();
}
