import type { FilesSettings } from './files';
import type { LayoutKey } from '$lib/layouts/keys';
import type { Announcement } from './announcement';
import type { DuplicateOf } from './duplicates';
import type { ThreadEvent } from './event';
import type { ForumPagesSet } from './forumPages';
import type { LinkPreview } from './previews';
import type { Ranks } from './ranks';
import type { SeoSettings, ThreadSettings } from './seo';

export type Locale = 'en' | 'ar';
export type I18nText = { en?: string; ar?: string };
export type TierKey =
	'pub' | 'pubreply' | 'pubstaff' | 'mem' | 'memreply' | 'memstaff' | 'staff' | 'priv';
export type ForumRole = 'anonymous' | 'member' | 'moderator' | 'admin';
/** A role an account can hold: every forum role except the signed-out one. */
export type AccountRole = Exclude<ForumRole, 'anonymous'>;
export type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'date' | 'url' | 'boolean';
export interface PostTypeField {
	key: string;
	label: I18nText;
	type: FieldType;
	required: boolean;
	options?: { value: string; label: I18nText }[];
}
export interface PostType {
	key: string;
	label: I18nText;
	icon: string;
	qa: boolean;
	fields: PostTypeField[];
}
export type ThemeTokenName =
	| 'background'
	| 'foreground'
	| 'card'
	| 'card-foreground'
	| 'popover'
	| 'popover-foreground'
	| 'primary'
	| 'primary-foreground'
	| 'secondary'
	| 'secondary-foreground'
	| 'muted'
	| 'muted-foreground'
	| 'accent'
	| 'accent-foreground'
	| 'destructive'
	| 'border'
	| 'input'
	| 'ring'
	| 'highlight'
	| 'highlight-foreground'
	| 'success';
export type ThemeTokens = Record<ThemeTokenName, string>; // any CSS color; editor writes hex
export type FontKey =
	'noto-sans' | 'inter' | 'ibm-plex-sans-arabic' | 'noto-sans-arabic' | 'cairo' | 'tajawal';
export type ReadingFontKey = 'daftar-serif' | 'ui';
export interface ForumTheme {
	preset: string;
	light: ThemeTokens;
	dark: ThemeTokens;
	radius: number /*rem*/;
	font: FontKey;
	readingFont: ReadingFontKey;
}
export type SignupMode = 'open' | 'invite' | 'closed';
/** A member tag (badge): built-ins keep their key for life, only name and colour are editable. */
export interface MemberTag {
	key: string;
	builtin: boolean;
	name: I18nText;
	color: string;
}
export interface MemberGroup {
	key: string;
	name: I18nText;
	description: I18nText;
	members: string[];
	tags: string[];
	role: 'moderator' | null;
	/** Custom role keys every member gets (stored before custom roles: none). */
	custom_roles: string[];
}
/**
 * A /people record: the role the account holds itself (before groups), its direct tags, the
 * account role the bookkeeping last wrote or saw (null on records from before it was kept), and
 * the role a bookkeeping write is putting on the account (null when none is on its way).
 * The custom roles the same way, as sorted key lists: given directly, the ones the bookkeeping
 * last wrote or saw on the account (null on records from before they were kept), and the ones a
 * write is putting on it (null when none is on its way).
 */
export interface PersonRecord {
	own_role: AccountRole;
	tags: string[];
	applied_role: AccountRole | null;
	pending_role: AccountRole | null;
	custom_roles: string[];
	applied_custom: string[] | null;
	pending_custom: string[] | null;
}
/** A custom role's power in one category, a ladder: each includes the ones before it. */
export type Power = 'read' | 'reply' | 'start' | 'moderate';
/**
 * A custom role, defined in settings (array order = display order). `powers` is what the role
 * editor shows and Apply writes; `applied` is what the server's permissions hold (null: not
 * created on the server), which the client works out powers from. `ceiling`, present only while
 * an apply is unfinished (or failed), is the most the server's records may grant meanwhile: the
 * role reads Not applied and its categories' keys stay held until an apply finishes and clears
 * it. `retired`: being deleted.
 */
export interface CustomRole {
	key: string;
	name: I18nText;
	description: I18nText;
	powers: Record<string, Power>;
	applied: Record<string, Power> | null;
	ceiling?: Record<string, Power>;
	retired?: true;
}
export interface ForumSettings {
	name: I18nText;
	tagline: I18nText;
	default_locale: Locale;
	theme: ForumTheme;
	features: {
		reactions: boolean;
		reaction_kinds: string[];
		/**
		 * Each listed kind's icon (model/reactionIcons.ts keys). normalizeSettings fills it; a
		 * built-in kind without one draws its default.
		 */
		reaction_icons?: Record<string, string>;
		/** Kind → color key from model/reactionColors (`plain` = the text color); filled by normalizeSettings. */
		reaction_colors?: Record<string, string>;
		/** The reaction kind Jawab's "helpful" vote toggles (settings.ts normalizes it). */
		helpful_kind?: string | null;
		polls: boolean;
		attachments: boolean;
		max_attachment_mb: number;
		/**
		 * File attachments and voice notes (model/files.ts). Absent on a forum that never saved them:
		 * off (filesSettings). Saved only once "Update forum" brought them (ATTACHMENTS_READY).
		 */
		files?: FilesSettings;
		notifications: boolean;
		follow_alerts: boolean;
		/** The "Who's online" strip (heartbeat-driven). */
		online: boolean;
		/** The "Top contributors" panel. */
		top_contributors: boolean;
		/** Signatures under a member's posts (the member's own text is in their profile). */
		signatures: boolean;
		/**
		 * Events on threads and the /events page. A stored body without it reads as off: the
		 * "Update forum" that brings events to an older forum switches them on (model/event.ts).
		 */
		events: boolean;
		/**
		 * Link previews (model/previews.ts): cards for links alone on their lines, made by the
		 * montada_api plugin. Absent reads as on (they still need the plugin and "Update forum").
		 */
		link_previews?: boolean;
		/**
		 * The approval queue (feature 8): posts from new members wait for review until this many
		 * (`review_posts`) were approved. Turned on and off from its own card only (the member
		 * role's grants change with it).
		 */
		review_new?: boolean;
		review_posts?: number;
		/** A turn-on or turn-off of the queue that has not finished yet (queue.ts applyQueue). */
		review_applying?: 'on' | 'off' | null;
		/**
		 * Auto-moderation rules are set (model/automod.ts; the rules themselves are staff-only): the
		 * app reads a new or edited post back to learn whether the plugin removed, held or undid it.
		 */
		automod?: boolean;
	};
	access: { require_login_to_read: boolean; signup: SignupMode };
	auth: { password: boolean; otp: boolean };
	post_types: PostType[];
	home: { default_view: 'latest' | 'top' | 'categories' };
	/** The sign-in pages' brand panel; empty texts fall back to the forum name and tagline. */
	auth_page: { title: I18nText; description: I18nText };
	member_tags: MemberTag[];
	custom_roles: CustomRole[];
	/** The layout theme of the public pages. */
	layout: LayoutKey;
	/** Named groups of categories, in display order. */
	sections: Section[];
	/** The announcement bar above every page (model/announcement.ts); null: none. */
	announcement: Announcement | null;
	/** Which of the Rules and About pages are written (model/forumPages.ts). */
	pages: ForumPagesSet;
	/** Earned ranks beside members' names (model/ranks.ts); null: never set up (off). */
	ranks: Ranks | null;
	/** Search engine & crawler settings (model/seo.ts); normalized on read. */
	seo?: SeoSettings;
	/** Thread display & pagination settings (model/seo.ts); normalized on read. */
	threads?: ThreadSettings;
}
/** A named group of categories; a category joins one by its `key`. */
export interface Section {
	key: string;
	name: I18nText;
}
export interface Category {
	key: string;
	name: I18nText;
	description: I18nText;
	icon: string;
	color: string;
	order: number;
	parent: string | null;
	post_types: string[];
	tier: TierKey;
	/** The key of the section it belongs to; null or absent: none. */
	section?: string | null;
	/** Its own layout theme; null or absent: the forum's. */
	layout?: LayoutKey | null;
	/** Starting text for new threads (Markdown, model/template.ts); '', null or absent: none. */
	template?: string | null;
	/** Slow mode: each member posts once per this many seconds here (model/slowMode.ts); null: off. */
	slow_mode_seconds?: number | null;
	/** Close threads after this many days without new posts (model/autoClose.ts); null: off. */
	auto_close_days?: number | null;
}
export interface PostRef {
	subpath: string;
	shortname: string;
} // subpath with leading slash
export interface Poll {
	question: string;
	options: { key: string; label: string }[];
	multiple: boolean;
	closes_at: string | null;
}
/**
 * An earlier version of a post, kept in its body's `revisions` (oldest first, at most
 * MAX_REVISIONS): `at` is when it was written (the edit that made it, else the post's
 * creation), an ISO instant; `title` on a thread's only. Only the title and text are kept.
 */
export interface PostRevision {
	at: string;
	body: string;
	title?: string;
}
export interface ThreadBody {
	title: string;
	body: string;
	tags: string[];
	pinned: boolean;
	locked: boolean;
	deleted: boolean;
	accepted_reply: string | null;
	poll: Poll | null;
	/** The thread's event (model/event.ts), or null. */
	event?: ThreadEvent | null;
	fields: Record<string, unknown>;
	/** ISO instant of the last content (title/body) edit, written by the posting track (R21); null if never edited. */
	edited_at?: string | null;
	/** The kept earlier versions, oldest first (none on a deleted post). */
	revisions?: PostRevision[];
	/** Slow mode on this thread alone, set by staff (model/slowMode.ts); absent: its category's. */
	slow_mode_seconds?: number;
	/**
	 * A wiki (model/wiki.ts): members who may reply in its category edit its text. Stored once set:
	 * `false` is a thread that was a wiki; absent, one that never was.
	 */
	wiki?: boolean;
	/**
	 * Marked a duplicate of another thread by staff (model/duplicates.ts); absent or null: not one.
	 */
	duplicate_of?: DuplicateOf | null;
	/** The mark locked the thread ("Not a duplicate" then unlocks it). */
	duplicate_locked?: boolean;
	/**
	 * Locked by auto-close (model/autoClose.ts): `auto`, with the category's days then. Absent on a
	 * thread nobody closed so, or one staff reopened since.
	 */
	closed_reason?: 'auto' | null;
	closed_days?: number | null;
	/** Cards of the links alone on their lines (model/previews.ts); none on a deleted post. */
	previews?: LinkPreview[];
}
export interface ReplyBody {
	body: string;
	quote_of: string | null;
	/** The reply a side reply sits under (its host); null for a top-level reply. */
	parent: string | null;
	deleted: boolean;
	/** ISO instant of the last content edit (R21); null if never edited. */
	edited_at?: string | null;
	/** The kept earlier versions, oldest first (none on a deleted post). */
	revisions?: PostRevision[];
	/** Cards of the links alone on their lines (model/previews.ts); none on a deleted post. */
	previews?: LinkPreview[];
}
export interface Thread {
	/** The dmart uuid; the key of the member's read and follow records. */
	uuid: string;
	ref: PostRef;
	shortname: string;
	tier: TierKey;
	category: string;
	postType: string;
	owner: string;
	createdAt: Date;
	updatedAt: Date;
	body: ThreadBody;
}
export interface Reply {
	/** The dmart uuid; the key of the member's saved record. */
	uuid: string;
	ref: PostRef;
	shortname: string;
	thread: PostRef;
	owner: string;
	createdAt: Date;
	updatedAt: Date;
	body: ReplyBody;
}
export interface Profile {
	shortname: string;
	displayname: string;
	bio: string;
	locale: Locale | null;
	avatar: string | null;
	/** Whether the member shows in "Who's online"; absent in the stored body means shown. */
	show_online: boolean;
	/** Shown under the member's posts (inline markdown, at most 300 characters); '' for none. */
	signature: string;
	/**
	 * The account deleted itself ("Delete my account" marks its profile entry inactive before
	 * the delete): the profile stays, wiped, for its old posts' names. Absent: an account in use.
	 */
	deleted?: boolean;
}
export interface Reaction {
	owner: string;
	kind: string;
}
export interface PollVote {
	owner: string;
	options: string[];
}
export type NotificationKind =
	| 'reply'
	| 'mention'
	| 'accepted'
	| 'moderation'
	| 'follow_reply'
	| 'side_reply'
	| 'quote'
	| 'follow_thread'
	| 'duplicate'
	| 'follow_search';

/** One row of a thread's reply index (read from the index query). */
export interface IndexedReply {
	shortname: string;
	parent: string | null;
	owner: string;
	createdAt: Date;
	deleted: boolean;
}
export interface ForumNotification {
	shortname: string;
	kind: NotificationKind;
	actor: string;
	target: PostRef;
	excerpt: string;
	read: boolean;
	createdAt: Date;
	/** A `follow_thread` alert: whether the member follows the thread's category or a tag of it. */
	via?: TopicKind;
	/** A `follow_search` alert: the words of the member's saved search the new thread matches. */
	query?: string;
}
export type FollowState = 'following' | 'muted';
export interface ReadRecord {
	key: string;
	/** The thread's own full path ('/c/<tier>/<cat>/<thread>'), as in FollowRecord. */
	threadSubpath: string;
	seen: number;
	readAt: Date;
}
export interface FollowRecord {
	key: string;
	threadSubpath: string;
	state: FollowState;
	since: Date;
}
/** What a member may follow besides threads (round 2). */
export type TopicKind = 'category' | 'tag';
/** A member's follow of a category (`target`: its key) or a tag (`target`: the tag). */
export interface TopicFollow {
	key: string;
	kind: TopicKind;
	target: string;
	since: Date;
}
/**
 * A member's saved search (round 3, search alerts): the words as typed and the search's category
 * (key) and tag, null when it had none.
 */
export interface SearchAlert {
	key: string;
	query: string;
	category: string | null;
	tag: string | null;
	since: Date;
}
export type SavedKind = 'thread' | 'reply';
/** A member's saved post (/saved/<member>/<post key>), as stored when it was saved. */
export interface SavedRecord {
	key: string;
	/** The post's subpath when it was saved, with a leading slash (its ref's). */
	postSubpath: string;
	postShortname: string;
	kind: SavedKind;
	savedAt: Date;
}
/**
 * A member's mute list (/prefs/<member>/mutes): the members they ignore (by shortname) and the
 * categories they mute (by key).
 */
export interface MuteList {
	members: string[];
	categories: string[];
}
export interface Report {
	shortname: string;
	target: PostRef;
	reason: string;
	note: string;
	/** The reported post's category key; '' when its target could not be parsed. */
	category: string;
	/** True unless the category is known and not "Only the roles I choose". */
	private: boolean;
	status: 'open' | 'resolved';
	resolution: string | null;
	reporter: string;
	createdAt: Date;
}
export interface SessionUser {
	shortname: string;
	roles: string[];
	email: string | null;
}
