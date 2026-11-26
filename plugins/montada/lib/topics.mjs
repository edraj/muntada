// What montada_follow knows of category and tag follows (round 2, the app's
// forum/followTopics.ts): who is told of a new thread. Pure, so the unit tests cover it; the
// hook itself is follow.mjs's (it shares the reply alerts' batches and writes).
//
// A member follows a category or a tag with a `follow_record` in their own folder,
// /follows/<member>/<name>, whose body says what (`kind`: category or tag, `target`: the
// category's key or the tag) and since when; the name is a hash the plugin never needs.
import { isCategoryKey, isSafeTag, isShortname, threadKey } from './forum.mjs';

/** Tags of one thread looked up at most (a thread carries 5; old data may carry more). */
export const TAGS_MAX = 10;

/** A new-thread alert's shortname in the recipient's inbox: one per thread, whatever led to it. */
export function threadAlertShortname(/** @type {string} */ threadUuid) {
	return `ft_${threadKey(threadUuid)}`;
}

/** The thread's tags that can be followed (the tag rule), distinct, at most TAGS_MAX. */
export function followableTags(/** @type {unknown} */ tags) {
	if (!Array.isArray(tags)) return [];
	return [...new Set(tags.filter(isSafeTag))].slice(0, TAGS_MAX);
}

/**
 * The search for the follow records of a category and some tags (members' folders under
 * /follows): records that follow one of these targets as a category or a tag. Only a category
 * key and tags the tag rule allows reach it ('' when there is nothing to look for).
 * @param {string} category @param {string[]} tags
 */
export function topicSearch(category, tags) {
	const targets = [...(isCategoryKey(category) ? [category] : []), ...tags.filter(isSafeTag)];
	if (!targets.length) return '';
	return `@payload.body.state:following @payload.body.kind:category|tag @payload.body.target:${targets.join('|')}`;
}

/**
 * The category and tag follows query records give, `/follows/<member>/<name>`.
 * @param {any[]} records
 * @returns {{ member: string, kind: 'category' | 'tag', target: string }[]}
 */
export function topicRows(records) {
	const out = [];
	for (const r of records ?? []) {
		const p = String(r?.subpath ?? '')
			.split('/')
			.filter(Boolean);
		if (p.length !== 2 || p[0] !== 'follows') continue;
		const b = r?.attributes?.payload?.body;
		if (b?.state !== 'following' || typeof b?.target !== 'string') continue;
		if (b.kind === 'category' || b.kind === 'tag')
			out.push({ member: p[1], kind: b.kind, target: b.target });
	}
	return out;
}

/**
 * Who is told of a new thread, before the mute and read checks: every member following its
 * category or one of its tags, never its author; with what led to it (the category when they
 * follow both); sorted, so a later delivery continues in the same order.
 * @param {{ rows: { member: string, kind: string, target: string }[], category: string,
 *   tags: string[], author: string }} i
 * @returns {{ member: string, via: 'category' | 'tag' }[]}
 */
export function planTopicRecipients(i) {
	/** @type {Map<string, 'category' | 'tag'>} */
	const via = new Map();
	for (const r of i.rows) {
		if (r.member === i.author || !isShortname(r.member)) continue;
		if (r.kind === 'category' && r.target === i.category) via.set(r.member, 'category');
		else if (r.kind === 'tag' && i.tags.includes(r.target) && !via.has(r.member))
			via.set(r.member, 'tag');
	}
	return [...via]
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([member, v]) => ({ member, via: v }));
}

/** A thread's title as a notification's excerpt: one line, at most `max` characters. */
export function titleExcerpt(/** @type {unknown} */ title, max = 140) {
	const text = (typeof title === 'string' ? title : '').replace(/\s+/g, ' ').trim();
	if (text.length <= max) return text;
	return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}
