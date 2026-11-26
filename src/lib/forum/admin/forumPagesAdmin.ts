// Admin › Settings › Pages: writes the Rules and About pages (/settings/pages), then the forum
// settings' `pages` flags that every page links by. The entry first: a reader who sees a link
// finds its page; a page whose flag write failed is only unlinked until the next save.
import { create, getEntry, update } from '$lib/dmart/client';
import {
	FORUM_PAGE_KEYS,
	forumPagesErrors,
	forumPagesSet,
	type ForumPages,
	type ForumPagesSet
} from '$lib/model/forumPages';
import { FORUM_PAGES, SUB } from '$lib/model/paths';
import { currentSettings, saveSettings } from './settingsAdmin';

const SCHEMA = 'forum_pages';

/** The body a save stores: blank text is no page (''), and both keys are always sent. */
export function storedForumPages(p: ForumPages): ForumPages {
	const out = { rules: '', about: '' };
	for (const k of FORUM_PAGE_KEYS) out[k] = p[k].trim() ? p[k] : '';
	return out;
}

/**
 * Saves both pages (validated first; nothing is sent when invalid), then the settings' flags when
 * they change. Returns the flags as saved.
 */
export async function saveForumPages(p: ForumPages): Promise<ForumPagesSet> {
	const errs = forumPagesErrors(p);
	if (errs.length) throw new Error(errs[0]);
	const body = storedForumPages(p);
	const attributes = { payload: { content_type: 'json', schema_shortname: SCHEMA, body } };
	if (await getEntry('content', SUB.settings, FORUM_PAGES))
		await update('content', SUB.settings, FORUM_PAGES, attributes);
	else await create('content', SUB.settings, FORUM_PAGES, { is_active: true, ...attributes });
	const flags = forumPagesSet(body);
	const s = await currentSettings();
	if (s.pages.rules !== flags.rules || s.pages.about !== flags.about)
		await saveSettings({ ...s, pages: flags });
	return flags;
}
