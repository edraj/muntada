// A demo inbox for one person (dev:seed's SEED_INBOX, splimter by default): a notification of
// every kind, so the bell, the pop-ups and the Notifications page can be looked at. The seed
// can't post as that person, so the notices point at the cooking threads' posts; two replies
// that @mention them are added to the weeknight dinner diary (one of them a side reply), so the
// mention and the side-reply notices land on posts that really name them.
import type { NotificationKind } from '../../src/lib/model/types';

/** A reply the demo adds to a cooking thread (`parent`: a side reply under that reply). */
export interface SeedExtraReply {
	thread: string;
	shortname: string;
	by: string;
	body: string;
	parent?: string;
}

/**
 * One notification, oldest first (the seed writes them in this order). `target` is a thread key,
 * or a reply's shortname (`<thread>_r<n>`, or an extra reply's); `actor` writes it, as the app
 * does, so it must be the target's author (or the thread's author for `accepted`, a moderator
 * for `moderation`).
 */
export interface SeedNotice {
	key: string;
	kind: NotificationKind;
	actor: string;
	thread: string;
	target: string;
	action?: 'pinned' | 'locked' | 'deleted' | 'moved';
	read?: boolean;
}

export function inboxDemo(user: string): { replies: SeedExtraReply[]; notices: SeedNotice[] } {
	return {
		replies: [
			{
				thread: 'cook_dinners',
				shortname: 'cook_dinners_m1',
				by: 'theo',
				body: `@${user} you run this place, so you have to tell us: what did *you* cook tonight? Toast counts.`
			},
			{
				thread: 'cook_dinners',
				shortname: 'cook_dinners_m2',
				by: 'salma',
				parent: 'cook_dinners_m1',
				body: `@${user} نعم، شاركنا! I want the recipe if it has lemon in it 🍋`
			}
		],
		notices: [
			{
				key: 'seed_n1',
				kind: 'moderation',
				action: 'pinned',
				actor: 'mod1',
				thread: 'cook_guide',
				target: 'cook_guide',
				read: true
			},
			{
				key: 'seed_n2',
				kind: 'accepted',
				actor: 'alice',
				thread: 'cook_caramel',
				target: 'cook_caramel_r2',
				read: true
			},
			{
				key: 'seed_n3',
				kind: 'follow_reply',
				actor: 'theo',
				thread: 'cook_sourdough',
				target: 'cook_sourdough_r6',
				read: true
			},
			{
				key: 'seed_n4',
				kind: 'moderation',
				action: 'locked',
				actor: 'mod1',
				thread: 'cook_oils',
				target: 'cook_oils'
			},
			{
				key: 'seed_n5',
				kind: 'reply',
				actor: 'rania',
				thread: 'cook_shakshuka',
				target: 'cook_shakshuka_r3'
			},
			{
				key: 'seed_n6',
				kind: 'reply',
				actor: 'salma',
				thread: 'cook_maqluba',
				target: 'cook_maqluba_r2'
			},
			{
				key: 'seed_n7',
				kind: 'mention',
				actor: 'theo',
				thread: 'cook_dinners',
				target: 'cook_dinners_m1'
			},
			{
				key: 'seed_n8',
				kind: 'side_reply',
				actor: 'salma',
				thread: 'cook_dinners',
				target: 'cook_dinners_m2'
			},
			{
				key: 'seed_n9',
				kind: 'reply',
				actor: 'bob',
				thread: 'cook_dinners',
				target: 'cook_dinners_r19'
			},
			{
				key: 'seed_n10',
				kind: 'quote',
				actor: 'rania',
				thread: 'cook_dinners',
				target: 'cook_dinners_r29'
			}
		]
	};
}

/** A notice's excerpt: the post's text without Markdown (the app's excerpt() needs a DOM). */
export function plainExcerpt(md: string, max = 140): string {
	const text = md
		.replace(/^>.*$/gm, '') // quoted text
		.replace(/\{\{img:[a-z0-9_]+\}\}/g, '') // seed pictures
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '') // pictures
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links: their text
		.replace(/<[^>]+>/g, '')
		.replace(/[*_`~#|]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
}
