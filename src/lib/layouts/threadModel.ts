/*
 * What a layout's thread view reads (layout themes spec §6): the thread page keeps every bit of the
 * thread's logic (the reply window, the opening point, read tracking, side conversations, link
 * jumps, follow, the keyboard) and hands its view this model. The view only draws: it reads the
 * state through the getters, calls the page's own functions as actions, and passes the two-way
 * bindings on as function bindings (`bind:x={() => b.get(), (v) => b.set(v)}`).
 */
import type ReplyComposer from '$lib/components/post/ReplyComposer.svelte';
import type { ReactionTether } from '$lib/components/post/ReactionTooltip.svelte';
import type { TimelinePost, JumpBy } from '$lib/components/thread/timeline';
import type { ReplyLayout } from '$lib/forum/conversations';
import type { JumpPhase } from '$lib/forum/replyWindow';
import type { Cached } from '$lib/state/cache.svelte';
import type { Category, IndexedReply, Reply, Thread, TierKey } from '$lib/model/types';

/** A value the view binds two ways, held by the page. */
export interface Binding<T> {
	get(): T;
	set(v: T): void;
}

/**
 * A side conversation opened this visit. It stays mounted once opened: Hide replies only hides it
 * (`shown`). `target` is the reply it opens at (a link, the opening point).
 */
export interface Opened {
	shown: boolean;
	target: string | null;
}

/**
 * Numbered pages, for a layout whose paging is `'pages'` (Classic): page N is the main list's
 * reply page N - 1 (20 replies), named by `?page=N`, with the opening post above page 1. Side
 * replies stay under their host and don't count.
 */
export interface ThreadPages {
	/** The page shown (from 1). */
	readonly page: number;
	/** How many pages the main list takes (at least 1). */
	readonly count: number;
	/**
	 * Shows page n (kept within the pages) as a history entry (`?page=n`), keeping the focus;
	 * the page scrolls to its first post (the opening post on page 1) once it is in.
	 */
	goToPage(n: number): void;
}

export interface ThreadViewModel {
	// ── The thread and its category.
	/** The thread's category, when the person can read it. */
	readonly cat: Category | null;
	readonly thread: Thread | null;
	/** The thread's post type is a Q&A one (Asked, Solved). */
	readonly qa: boolean;
	/** The post type's label ('' without a type). */
	readonly typeLabel: string;
	/** The byline's full dates (its titles). */
	readonly dateFmt: Intl.DateTimeFormat;
	/** Every reply, side replies included (the heading and the byline). */
	readonly total: number;

	// ── Loading.
	/** The forum's settings are in (until then the thread can't be placed). */
	readonly settingsReady: boolean;
	readonly threadQ: Cached<Thread | null> | null;
	/** The window's first page of replies. */
	readonly firstPage: Cached<{ items: Reply[]; total: number }> | undefined;
	/** The reply index: it lays out the main list and the side conversations. */
	readonly indexQ: Cached<IndexedReply[]> | null;
	/** A page of the window is loading. */
	readonly pagesLoading: boolean;

	// ── The accepted answer (Q&A).
	readonly acceptedName: string | null;
	readonly acceptedQ: Cached<Reply | null> | null;
	/** The `data-post` key of the accepted answer's copy under the question. */
	readonly acceptedKey: string;

	// ── The window of main replies.
	/** The replies shown, each with its number in the whole thread (from 1). */
	readonly shown: readonly { r: Reply; n: number }[];
	/** Replies before the first one shown ("Show N earlier replies"). */
	readonly before: number;
	/** Where the thread opens is decided (the replies section waits for it). */
	readonly decided: boolean;
	/** The replies laid out into the main list and side conversations (null: the index isn't in). */
	readonly replyLayout: ReplyLayout | null;
	/** The page before the window that "Show earlier replies" is fetching (null: none). */
	readonly earlier: { key: string; page: number } | null;
	/** "Load more" shows. */
	readonly showMore: boolean;
	/** A missing page of the window is loading again. */
	readonly gapLoading: boolean;
	/** Main replies after the shown pages ("Load more (N left)"). */
	readonly later: number;
	/**
	 * Numbered pages, in a `'pages'` layout only (undefined in `'window'` mode). There the visit
	 * shows one page, with no fold, and doesn't use "Load more".
	 */
	readonly pages?: ThreadPages;

	// ── Side conversations.
	/** The conversations opened this visit, by host. */
	readonly openHosts: Readonly<Record<string, Opened>>;
	/** Each host's side reply names. */
	readonly sideNames: ReadonlyMap<string, readonly string[]>;
	/** The member's `seen` when the visit began, which the lines' "N new" count against. */
	readonly lineBase: number | null;
	/**
	 * The main reply that was the member's first unread one when the visit began, and how many
	 * main replies were new then (`firstNewOf`). Null for visitors, on a first visit, when nothing
	 * was new, and when the visit opened at a link. Set once per visit.
	 */
	readonly firstNew: { name: string; count: number } | null;

	// ── Who is reading, and what they can do.
	/** The signed-in member's shortname; null for visitors. */
	readonly member: string | null;
	/** Someone is signed in (a member or not). */
	readonly signedIn: boolean;
	/** The person may reply in this category (a member with posting rights there). */
	readonly canReply: boolean;
	/** The person may reply in this thread: a locked one takes replies only from its moderators. */
	readonly canWrite: boolean;
	/** Sign in, then come back here. */
	readonly loginHref: string;
	/** The tiers the person reads whole (not through a custom role). */
	readonly accessTiers: readonly TierKey[];

	// ── The parts loaded once signed in (memberParts): visitors never download them.
	/** The reply box, once its code is in (null until then: a quote made meanwhile waits). */
	readonly ReplyComposer: typeof ReplyComposer | null;
	/** The reply box, post actions or moderator menu failed to load: say so, with Retry. */
	readonly partsFailed: boolean;
	/** The person has pressed Retry: while a part still fails, offer Reload instead. */
	readonly partsRetried: boolean;
	/** Import the failed parts again. */
	readonly retryParts: () => void;
	/** The one "who reacted" tooltip every post's reactions share (render it once). */
	readonly reactionTether: ReactionTether;

	// ── The top bar.
	/** Back to the list the thread was opened from. */
	readonly back: { href: string; label: string };
	/** Follow / Following, for a member; undefined: no button. */
	readonly follow: { following: boolean | null; busy: boolean; ontoggle: () => void } | undefined;
	/** The previous and next thread of that list. */
	readonly prev: string | null;
	readonly next: string | null;

	// ── The rest.
	/** Where a jump to a linked post stands (null: none). */
	readonly jumpPhase: JumpPhase | null;
	/** The thread's replies subpath: the view keys the reply box and the timeline on it. */
	readonly repliesPath: string;
	/** The timeline's posts (null: no timeline). */
	readonly timeline: TimelinePost[] | null;

	// ── Actions (the page's own functions).
	/** "Show earlier replies". */
	readonly unfold: () => void;
	/** "Load more". */
	readonly loadMore: () => void;
	/** A closed line's click: open or hide its conversation. */
	readonly toggle: (host: string) => void;
	/** Hide replies. */
	readonly hide: (host: string) => void;
	/** The region id of a host's conversation (its line's aria-controls). */
	readonly regionId: (host: string) => string;
	/** Reply on a reply: open its conversation and focus its box. */
	readonly replyTo: (r: Reply) => void;
	/** Reply ('') or Quote ('> text') into the reply box. */
	readonly onquote: (md: string, post: Thread | Reply | null) => void;
	/** Who wrote a loaded post ("In reply to <name>"). */
	readonly authorOf: (name: string | null) => string | null;
	/** A main reply was passed. */
	readonly passMain: (t: Thread, name: string) => void;
	/** A closed line was scrolled by. */
	readonly passLine: (t: Thread, host: string) => void;
	/** Side replies were passed. */
	readonly pass: (t: Thread, names: readonly string[]) => void;
	/** The page is scrolling itself to a landing: a post leaving through the top isn't passed. */
	readonly settling: () => boolean;
	/** A conversation's target is in (found) or can't come in. */
	readonly arrived: (name: string, found: boolean) => void;
	/** The side replies an open conversation has loaded. */
	readonly noteSide: (t: Thread, rs: readonly Reply[]) => void;
	/** A jump from the timeline. */
	readonly jumpTo: (name: string, by: JumpBy) => void;

	// ── Two-way bindings.
	/** The reply box's quote (ReplyComposer `quote`). */
	readonly quote: Binding<string | undefined>;
	/** The post last quoted (ReplyComposer `quoteOf`). */
	readonly quoteOf: Binding<string | null>;
	/** What a host's conversation box opens with (SideConversation `prefill`). */
	readonly prefill: (host: string) => Binding<string | undefined>;
	/**
	 * The document column: the page's keyboard finds the posts (`[data-post]`) in it, and its one
	 * profile card (MentionCard) serves every post in it.
	 */
	readonly doc: Binding<HTMLElement | null>;
}
