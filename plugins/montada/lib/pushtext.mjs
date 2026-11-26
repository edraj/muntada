// What a phone notification says, in the recipient's language: the actor's name and the phrase
// the inbox shows for that kind of alert (src/lib/state/notifications.svelte.ts
// notificationPhraseKey). The plugin folder holds no i18n files, so the phrases are copied here,
// keyed by their i18n key; a unit test holds them to src/lib/i18n/{en,ar}/*.json.

/** @type {Readonly<Record<'en' | 'ar', Readonly<Record<string, string>>>>} */
export const PHRASES = Object.freeze({
	en: Object.freeze({
		'engage.notif_reply': 'replied to your post',
		'engage.notif_side_reply': "replied in a conversation you're part of",
		'engage.notif_quote': 'quoted your reply',
		'engage.notif_follow_reply': 'replied in a thread you follow',
		'engage.notif_mention': 'mentioned you',
		'engage.notif_accepted': 'accepted your answer',
		'engage.notif_moderation': 'moderated your post',
		'engage.notif_moderation_pinned': 'pinned your thread',
		'engage.notif_moderation_locked': 'locked your thread',
		'engage.notif_moderation_deleted': 'deleted your post',
		'engage.notif_moderation_moved': 'moved your thread',
		'suspensions.notif_warned': 'warned you',
		'suspensions.notif_suspended': 'suspended your account',
		'suspensions.notif_unsuspended': 'lifted your suspension',
		'queue.notif_approved': 'approved your post',
		'queue.notif_rejected': 'rejected your post',
		'queue.notif_published_reply': 'approved a new reply in your thread',
		'queue.notif_published_mention': 'approved a post that mentions you',
		'queue.notif_published_quote': 'approved a reply that quotes you',
		'duplicates.notif_duplicate': 'marked your thread as a duplicate',
		'searchalerts.notif_follow_search': 'started a thread matching ‘{query}’',
		'followtopics.notif_follow_thread': 'started a thread you follow',
		'followtopics.notif_follow_thread_category': 'started a thread in a category you follow',
		'followtopics.notif_follow_thread_tag': 'started a thread with a tag you follow'
	}),
	ar: Object.freeze({
		'engage.notif_reply': 'ردّ على مشاركتك',
		'engage.notif_side_reply': 'ردّ في محادثة تشارك فيها',
		'engage.notif_quote': 'اقتبس ردّك',
		'engage.notif_follow_reply': 'ردّ في موضوع تتابعه',
		'engage.notif_mention': 'أشار إليك',
		'engage.notif_accepted': 'قبِل إجابتك',
		'engage.notif_moderation': 'أجرى إجراءً إشرافيًا على مشاركتك',
		'engage.notif_moderation_pinned': 'ثبّت موضوعك',
		'engage.notif_moderation_locked': 'أقفل موضوعك',
		'engage.notif_moderation_deleted': 'حذف مشاركتك',
		'engage.notif_moderation_moved': 'نقل موضوعك',
		'suspensions.notif_warned': 'حذّرك',
		'suspensions.notif_suspended': 'أوقف حسابك',
		'suspensions.notif_unsuspended': 'رفع الإيقاف عن حسابك',
		'queue.notif_approved': 'قبل مشاركتك',
		'queue.notif_rejected': 'رفض مشاركتك',
		'queue.notif_published_reply': 'قبل ردًا جديدًا في موضوعك',
		'queue.notif_published_mention': 'قبل مشاركة تذكرك',
		'queue.notif_published_quote': 'قبل ردًا يقتبس منك',
		'duplicates.notif_duplicate': 'وسم موضوعك بأنه مكرر',
		'searchalerts.notif_follow_search': 'بدأ موضوعًا يطابق بحثك «{query}»',
		'followtopics.notif_follow_thread': 'بدأ موضوعًا تتابعه',
		'followtopics.notif_follow_thread_category': 'بدأ موضوعًا في قسم تتابعه',
		'followtopics.notif_follow_thread_tag': 'بدأ موضوعًا بوسم تتابعه'
	})
});

/** The kinds a notification may have (model/types.ts NotificationKind). */
export const KINDS = Object.freeze([
	'reply',
	'mention',
	'accepted',
	'moderation',
	'follow_reply',
	'follow_thread',
	'side_reply',
	'quote',
	'duplicate',
	'follow_search'
]);

const SUSPENSION_ACTIONS = ['warned', 'suspended', 'unsuspended'];
const QUEUE_ACTIONS = [
	'approved',
	'rejected',
	'published_reply',
	'published_mention',
	'published_quote'
];
const POST_ACTIONS = ['pinned', 'locked', 'deleted', 'moved'];

/**
 * The i18n key of the phrase after the actor's name (notificationPhraseKey): a moderation
 * action's own, a new thread's by what is followed (`via`), else the kind's; null for a kind the
 * forum doesn't have.
 * @param {unknown} kind @param {unknown} action @param {unknown} [via]
 */
export function phraseKey(kind, action, via) {
	if (typeof kind !== 'string' || !KINDS.includes(kind)) return null;
	// a new thread where the member follows (round 2): its words live with that feature
	if (kind === 'follow_thread')
		return via === 'category' || via === 'tag'
			? `followtopics.notif_follow_thread_${via}`
			: 'followtopics.notif_follow_thread';
	// staff marked the recipient's thread a duplicate (round 3): its words live with that feature
	if (kind === 'duplicate') return 'duplicates.notif_duplicate';
	// a saved search's alert keeps its words with its feature (round 3)
	if (kind === 'follow_search') return 'searchalerts.notif_follow_search';
	if (kind === 'moderation' && typeof action === 'string') {
		if (SUSPENSION_ACTIONS.includes(action)) return `suspensions.notif_${action}`;
		if (QUEUE_ACTIONS.includes(action)) return `queue.notif_${action}`;
		if (POST_ACTIONS.includes(action)) return `engage.notif_moderation_${action}`;
	}
	return `engage.notif_${kind}`;
}

// First-strong isolate and pop directional isolate, as the app's toasts put around a name: a
// right-to-left name can't reorder the sentence around it (and a left-to-right one in Arabic).
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

/** A search alert's words in a phone notification's title, at most (the schema keeps 100). */
export const QUERY_SHOWN = 100;

/**
 * A notification's title: "<actor> <phrase>" in `locale`; null for an unknown kind. A phrase's
 * `{query}` (a search alert's) becomes the alert's words, isolated as the name is, on one line
 * and at most QUERY_SHOWN characters. `via`: what a new-thread alert's member follows.
 * @param {'en' | 'ar'} locale @param {unknown} kind @param {unknown} action @param {string} actor
 * @param {{ query?: unknown, via?: unknown }} [values]
 */
export function pushTitle(locale, kind, action, actor, values = {}) {
	const key = phraseKey(kind, action, values.via);
	const phrase = key ? (PHRASES[locale] ?? PHRASES.en)[key] : null;
	if (!phrase) return null;
	const query = (typeof values.query === 'string' ? values.query : '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, QUERY_SHOWN);
	return `${FSI}${actor}${PDI} ${phrase.replace('{query}', () => `${FSI}${query}${PDI}`)}`;
}
