// Post templates: a category's starting text for new threads (Markdown, on its /categories entry as
// `template`). The new-thread form fills it in when the member picks the category and the body is
// empty or still the previous category's untouched starting text; a member's own text is never
// replaced. "Update forum" adds the field to an older forum's category schema (its `templates`
// step then writes /settings/templates_ready, which the admin's category form waits for).

/** The most a category's starting text may hold (the category schema refuses more). */
export const TEMPLATE_MAX = 4000;

/** The text with Windows and old Mac line ends made `\n` (what the editor keeps). */
const lf = (s: string) => s.replace(/\r\n?/g, '\n');

/** A category's starting text as the form fills it in: '' when it has none (or only blanks). */
export function templateOf(c: { template?: string | null } | null | undefined): string {
	const t = typeof c?.template === 'string' ? lf(c.template) : '';
	return t.trim() ? t : '';
}

/** True when `body` is still exactly the starting text `applied` (never for no starting text). */
export function untouched(body: string, applied: string): boolean {
	return applied !== '' && lf(body) === applied;
}

/**
 * The body once the picked category changes: `next` (the new category's starting text, '' for
 * none) when the body is empty or still exactly `applied`, the starting text the form filled in
 * last; otherwise the member's own text, as it is.
 */
export function bodyForCategory(body: string, applied: string, next: string): string {
	if (!body.trim()) return next || body;
	return untouched(body, applied) ? next : body;
}

/** What a draft keeps of the body: nothing while it is the untouched starting text. */
export function draftBody(body: string, applied: string): string {
	return untouched(body, applied) ? '' : body;
}

/** The starting text as stored: null when there is none (dmart's update then drops the key). */
export function storedTemplate(t: string | null | undefined): string | null {
	return typeof t === 'string' && t.trim() ? lf(t) : null;
}
