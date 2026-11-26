<!--
  Daftar's full-page thread (spec §6.4, §6.7, §7; side conversations).
  - Top bar: Back to the list the thread was opened from (Esc), Follow / Following (`f`), and the
    previous / next thread of that list.
  - Document column (up to 64rem, the width of the main column; no side panel): the category,
    title and byline, the question, the accepted answer, then the main list of replies as ruled
    rows, oldest first, in a window of 20-reply pages, "Load more", and the reply box.
  Replies: the reply index (`listReplyIndex`: every reply in light form, one request per 1,000)
  lays the thread out (`layoutReplies`) and gives its reply count. The main list holds the
  top-level replies and the orphans (side replies whose parent is gone); the replies section
  waits for the index. Under a main reply with side replies, a closed line (SideLine) shows its
  conversation; the line, or Reply on that reply or on one of its side replies, opens the
  conversation (SideConversation) below it. Hide replies hides it but keeps it mounted for the
  visit, so a draft in its box survives.
  Opening point: a member opens the thread at the first reply their read record doesn't cover
  (their record and a fresh index, then `openingFor`); the main replies before it fold into "Show
  N earlier replies". When that reply is a side reply, the thread opens at its host with the
  conversation open at it. The visit also notes its first new main reply and how many main
  replies were new (`firstNewOf`: the model's `firstNew`, which Saha marks).
  The index, the member's record (`readAt`: by the thread's path, confirmed by its key once the
  thread is in) and, for a visit that opens at the top (a visitor's, or a link's), the first page
  start from the URL alongside the thread's own read instead of after it.
  A link to a post (`#<shortname>`, e.g. from a notification, a search hit or a quote) jumps there
  instead: `locateReply` places it with the index (refreshed once for a reply it doesn't know
  yet), and a side reply's conversation opens at it.
  Timeline (ThreadTimeline, beside the column when its container is at least 74rem wide, so the
  column never narrows): the opening post and the main replies; it follows the reading, and its
  jump follows the post's link (the hash replaced, no history entry), so the link jump above does
  the loading, unfolding and scrolling. A jump to the post the hash already names scrolls there.
  Each thread gets a new timeline (keyed like the reply box): nothing of the last thread's (a key
  jump still waiting, a held target) carries into the next.
  Read tracking: a reply is passed once it has been at least half visible for a second, or once
  it leaves the screen through the top after being on it at all (`passWatch`), in the main list
  or in an open conversation; a closed line passes its side replies the same way (and again
  after a new side reply). A main reply passed also passes every shown main reply and closed
  line between where the visit landed (the top, the opening point, a link's target) and it
  (`passedThrough`), so End, a scrollbar drag or a fling passes what it scrolled over, and what
  lies above a link stays unread; the lines only from where the last pass reached, so a line
  passed earlier keeps a side reply posted under it later unread until it is passed again. While the page scrolls itself to a landing (`settling`), a post
  leaving through the top was moved, not passed. `seen` is the run of passed replies, in index
  order, from the record's `seen` when the visit began (`seenRun`), the member's own replies
  counting as passed (and never as "N new" on a line); `seenWriter` saves it and never lowers
  it. The writes are flushed on leaving and when the tab is hidden, then the lists' read records
  are refreshed.
  Keys: `j`/`k` move between posts (an open conversation's too) while one is focused, else open
  the next / previous thread; `r` reply, `q` quote the focused post, `f` follow, Esc back.
  Member tags: the authors of the loaded posts get their /badges in one query (primeBadges) once
  the first window is in, then one more only when a later window brings new authors, or when
  their tags are past their 10-minute max age (a revisit, a refocus); the chips wait for that
  first query (setMemberTagsGate) instead of sending one each.
  Profiles: the same authors and the names on the shown side lines are read in one query
  (primeProfiles) as they come in, and again on refocus, instead of one read per avatar.
  Numbered pages: a layout whose paging is 'pages' (Classic; LAYOUT_PAGING) shows one page of the
  main list at a time instead (page N the window of reply page N - 1, `?page=N`), with no fold and
  no "Load more". A visit opens on the page `?page=` names, else on its opening point's (scrolled
  to that reply), else on page 1; a link jumps to its reply's page and `?page=` is replaced to
  match. Going to a page adds a history entry, and Back / Forward show the page the URL names
  (none: the one the visit opened on). `j` on a page's last post opens the next page at its first
  post, `k` on its first the previous page at its last.
  Drawing: this page holds the logic above; the layout's ThreadView (its category's, else the
  forum's; Default's while another loads) draws the page from its model (ThreadViewModel).
  Bulk moderation (round 3): the page scopes the reply selection (`replyPicker`) to its thread, so
  the thread's moderation menu offers "Select replies" and the replies' footers their checkboxes;
  while selecting, the replies' toolbar (RepliesBulk) sticks to the bottom under the view. Another
  thread, another page of it (`?page=`) or leaving clears the selection; a hash change doesn't.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { setMemberTagsGate } from '$lib/components/forum/MemberTags.svelte';
	import { memberParts, retryParts } from '$lib/components/post/memberParts.svelte';
	import { provideReactionTooltip } from '$lib/components/post/ReactionTooltip.svelte';
	import { firstNewOf } from '$lib/components/thread/firstNew';
	import {
		jkMove,
		locateReply,
		openingFor,
		windowView,
		type JkMove,
		type OpeningPoint
	} from '$lib/components/thread/opening';
	import ThreadSkeleton from '$lib/components/thread/ThreadSkeleton.svelte';
	import WaitingPosts from '$lib/components/moderation/WaitingPosts.svelte';
	import { bulkParts } from '$lib/components/moderation/bulkParts.svelte';
	import { replyPicker } from '$lib/forum/admin/picker.svelte';
	import { timelinePosts, type JumpBy } from '$lib/components/thread/timeline';
	import { pickText } from '$lib/format';
	import { primeBadges } from '$lib/forum/badges/public';
	import { qaSchemas } from '$lib/forum/qaCounts';
	import { primeRanks } from '$lib/forum/ranks';
	import { cachedProfile, primeProfiles } from '$lib/forum/profiles';
	import { followsThread, getFollow, setFollow } from '$lib/forum/follows';
	import { needsForumUpdate } from '$lib/forum/upgrade';
	import { canReplyTo, quoteMarkdown } from '$lib/forum/posting';
	import {
		layoutReplies,
		lineSummary,
		passedThrough,
		placeOf,
		replyIntent,
		seenRun
	} from '$lib/forum/conversations';
	import { readAt, seenWriter } from '$lib/forum/reads';
	import { getReply, listReplies, listReplyIndex, repliesPerPage } from '$lib/forum/replies';
	import {
		earlierCount,
		FIRST_WINDOW,
		jumpStep,
		laterThanShown,
		loadEarlier,
		loadLater,
		pageFailed,
		pagesToRetry,
		placeWindow,
		windowPages,
		type JumpPhase,
		type ReplyWindow
	} from '$lib/forum/replyWindow';
	import { getThread } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { useShortcuts } from '$lib/keyboard.svelte';
	import {
		jkPage,
		landingOnPage,
		pageCount,
		pagedOpening,
		pageFromQuery,
		pageWindow
	} from '$lib/layouts/classic/paging';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { LAYOUT_PAGING } from '$lib/layouts/keys';
	import { threadParts } from '$lib/layouts/threadParts';
	import { contentLayout } from '$lib/layouts/resolve';
	import type { Opened, ThreadPages, ThreadViewModel } from '$lib/layouts/threadModel';
	import {
		categoryPath,
		followsPath,
		readsPath,
		repliesSubpath,
		threadKey,
		threadUrl
	} from '$lib/model/paths';
	import { catOf } from '$lib/model/access';
	import { ranksShown } from '$lib/model/ranks';
	import type { Category, PostRef, ReadRecord, Reply, Thread } from '$lib/model/types';
	import { homeListUrl, href, navAt } from '$lib/nav';
	import { COMMENT_TEXT_MAX, excerptOf, type CommentInput } from '$lib/seo/head';
	import { useSeo } from '$lib/seo/page.svelte';
	import { cached, invalidate, onRefocus, type Cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { neighbors } from '$lib/state/listMemory.svelte';
	import { session } from '$lib/state/session.svelte';

	const uid = $props.id();
	const catKey = $derived(page.params.cat ?? '');
	const shortname = $derived(page.params.thread ?? '');
	const settings = $derived(forum.settings);
	/** The thread's category, when the person can read it (its tier, or a custom role). */
	const cat = $derived.by((): Category | null => {
		const c = forum.category(catKey);
		return c && settings && session.access.canRead(c) ? c : null;
	});
	const ref = $derived<PostRef | null>(
		cat && shortname ? { subpath: categoryPath(cat.tier, cat.key), shortname } : null
	);
	const repliesPath = $derived(ref ? repliesSubpath(ref) : '');

	// Bulk moderation: the reply selection belongs to this thread, on this page of it.
	$effect(() => {
		const scope = repliesPath || null;
		untrack(() => {
			if (replyPicker.scope === scope) return;
			replyPicker.stop(true);
			replyPicker.scope = scope;
		});
	});
	afterNavigate(({ from, to }) => {
		if (from?.url.pathname !== to?.url.pathname || from?.url.search !== to?.url.search)
			replyPicker.stop(true);
	});
	onMount(() => () => {
		replyPicker.stop(true);
		replyPicker.scope = null;
	});
	// Live events on the thread entry (its category subpath) and below it refresh these.
	const tags = $derived(ref ? [ref.subpath, repliesPath] : []);
	/** The signed-in member (reads and follows are theirs alone); null for visitors. */
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	/**
	 * The thread's own layout: its category's, else the forum's. It draws the page (`parts`) and
	 * says how the replies page, fixed for a visit (the snapshot changes only with the pathname).
	 */
	const contentKey = $derived(contentLayout(pageLayout.forum, cat, pageLayout.categories));
	/**
	 * Numbered pages (a `'pages'` layout, Classic): the visit shows one page of the main list at a
	 * time, `?page=N`, unfolded, with no "Load more". Else (`'window'`, Default) the growing window.
	 */
	const paged = $derived(LAYOUT_PAGING[contentKey] === 'pages');
	/** The page the URL names (`?page=`), as written. */
	const queryPage = $derived(page.url.searchParams.get('page'));
	/** Top-level replies per numbered page (?page=N), shared across all layouts and crawlers. */
	const pageSize = $derived(repliesPerPage(settings));

	const threadQ = $derived.by(() => {
		const c = cat;
		const name = shortname;
		return c && ref ? cached(`thread:${repliesPath}`, tags, () => getThread(c, name)) : null;
	});
	const thread = $derived(threadQ?.data ?? null);
	// A schema-less thread has postType '': no type, so no type label, Q&A or custom fields.
	const postType = $derived(
		thread?.postType ? forum.settings?.post_types.find((p) => p.key === thread.postType) : undefined
	);
	const qa = $derived(postType?.qa === true);
	const acceptedName = $derived(qa ? (thread?.body.accepted_reply ?? null) : null);

	const acceptedQ = $derived.by(() => {
		const t = thread;
		const name = acceptedName;
		return t && name ? cached(`reply:${repliesPath}/${name}`, tags, () => getReply(t, name)) : null;
	});

	/**
	 * Every reply of the thread in light form (the index), refreshed with the replies: it lays out
	 * the main list and the side conversations, and gives the reply count. It starts from the URL's
	 * ref, alongside the thread.
	 */
	const indexQ = $derived.by(() => {
		const r = ref;
		const path = repliesPath;
		return r && path ? cached(`replyindex:${path}`, [path], () => listReplyIndex(r)) : null;
	});
	const layout = $derived(indexQ?.data ? layoutReplies(indexQ.data) : null);
	/** The orphans the main list adopts, joined: an index refresh that keeps them changes nothing. */
	const orphansKey = $derived(layout ? layout.orphans.join(',') : '');
	/** Numbered pages: how many the main list takes (1 until the index is in). */
	const pageTotal = $derived(pageCount(layout?.main.length ?? 0, pageSize));
	/**
	 * Numbered pages: the count `?page=` is held to. Infinity until the index is in and not being
	 * read again (a cached index may predate the page a link names): the page is held to it then.
	 */
	const knownCount = $derived(layout && !indexQ?.loading ? pageTotal : Infinity);
	/**
	 * Each host's side reply names (an open conversation's pages). An index refresh that keeps a
	 * host's names keeps its array, so its conversation sees no change.
	 */
	let namesMemo: ReadonlyMap<string, readonly string[]> = new Map();
	const sideNames = $derived.by(() => {
		const next = new Map(
			[...(layout?.sides ?? [])].map(([host, side]) => {
				const names = side.map((x) => x.shortname);
				const prev = namesMemo.get(host);
				const same = prev?.length === names.length && names.every((n, i) => n === prev[i]);
				return [host, same && prev ? prev : names] as const;
			})
		);
		namesMemo = next;
		return next;
	});

	// ── The list this thread was opened from (listMemory): Back and Esc, Previous and Next.
	const here = $derived(threadUrl({ category: catKey, shortname }));
	const nb = $derived(neighbors(here));

	const authorQ = $derived(thread ? cachedProfile(thread.owner) : null);
	const backUrl = $derived(nb.listUrl ?? homeListUrl(settings));
	const backLabel = $derived.by(() => {
		const at = navAt(backUrl, settings);
		if (at && 'category' in at) {
			const c = forum.category(at.category);
			return c ? pickText(c.name, i18n.locale) || c.key : at.category;
		}
		if (at?.list === 'categories') return $_('shell.categories');
		return $_(`shell.list_${at?.list ?? 'latest'}`);
	});

	// ── Read tracking (spec §7): one writer per member; `seen` only goes up.
	let writer: { user: string; w: ReturnType<typeof seenWriter>; dirty: boolean } | null = null;

	function see(t: Thread, n: number) {
		if (!writer) return;
		writer.dirty = true;
		writer.w.see(t, n);
	}

	/**
	 * Saves what was seen now, then refreshes the lists' read records (bold rows, counts) when
	 * something was written: re-opening a thread already read recomputes nothing.
	 */
	function flushReads(entry = writer) {
		if (!entry || !entry.dirty) return;
		entry.dirty = false;
		entry.w.flush().then(
			(wrote) => {
				if (wrote) invalidate(readsPath(entry.user));
			},
			(e) => {
				entry.dirty = true;
				console.warn('montada: could not save the read position', e);
			}
		);
	}

	$effect(() => {
		const user = member;
		if (!user) return;
		const entry = { user, w: seenWriter(user), dirty: false };
		writer = entry;
		return () => {
			flushReads(entry);
			if (writer === entry) writer = null;
		};
	});

	beforeNavigate(() => flushReads());

	/** The record a visit read when it began (null: none), so the writer needs no lookup of its own. */
	function know(user: string, t: Thread, rec: ReadRecord | null) {
		if (writer?.user === user) writer.w.know(t, rec);
	}

	// ── One visit of a thread: where it opened, the window of reply pages, the fold.
	interface Visit {
		key: string;
		/** Tells two visits of the same thread apart (a read that comes back late). */
		seq: number;
		win: ReplyWindow;
		/** The main-list index the thread opened at (the first unread reply or its host), or null. */
		anchor: number | null;
		/** "Show N earlier replies" was pressed (or a link pointed into the fold). */
		unfolded: boolean;
		/** The page has scrolled to the anchor (or found it gone). */
		scrolled: boolean;
		/**
		 * The member's `seen` when the visit began: null without a record (or for a visitor),
		 * undefined until the record is read. The run of passed replies starts there, and the
		 * lines' "N new" count against it.
		 */
		base: number | null | undefined;
		/** The side conversation the visit opened in, at that reply (its first unread one). */
		side: { host: string; reply: string } | null;
		/** The member's first new main reply when the visit began, and the count (`firstNewOf`). */
		firstNew: { name: string; count: number } | null;
		/**
		 * Numbered pages: the page the visit opened on, which a URL without `?page=` names (Back to
		 * where the visit began). Undefined in window mode.
		 */
		startPage?: number;
	}
	let visit = $state<Visit | null>(null);
	let visits = 0;
	const current = $derived(visit && visit.key === repliesPath ? visit : null);
	const win = $derived(current?.win ?? FIRST_WINDOW);

	function setWindow(w: ReplyWindow) {
		if (visit && visit.key === repliesPath) visit = { ...visit, win: w };
	}

	/** Bound to ReplyComposer (see onquote). */
	let quote = $state<string | undefined>(undefined);
	let quoteOf = $state<string | null>(null);

	// ── Side conversations opened this visit (by host). A conversation stays mounted once opened:
	// Hide replies only hides it (`shown`). `target` is the reply it opens at (a link, the opening
	// point), set only once the index places it in that conversation.
	let opened = $state<{ key: string; hosts: Record<string, Opened> }>({ key: '', hosts: {} });
	const openHosts = $derived<Record<string, Opened>>(
		opened.key === repliesPath ? opened.hosts : {}
	);
	/** Per host: what its reply box opens with ('' focuses it; an @mention is appended). Bound. */
	let prefill = $state<Record<string, string | undefined>>({});

	function setOpen(host: string, o: Opened) {
		if (opened.key === repliesPath) opened.hosts[host] = o;
	}

	/** The region of `host`'s conversation (its closed line's aria-controls). */
	const regionId = (host: string) => `side-${uid}-${host}`;

	/** A line click: open or hide the conversation. */
	function toggle(host: string) {
		const o = openHosts[host];
		setOpen(host, { shown: !o?.shown, target: o?.target ?? null });
	}

	/** Hide replies: the region stays mounted; the focus goes back to the line, or to the host. */
	function hide(host: string) {
		const o = openHosts[host];
		if (!o) return;
		setOpen(host, { shown: false, target: o.target });
		void tick().then(() => {
			const id = CSS.escape(regionId(host));
			const line = doc?.querySelector<HTMLElement>(`[aria-controls="${id}"]`);
			if (line) line.focus();
			else focusPost(document.getElementById(host) ?? undefined);
		});
	}

	/**
	 * Reply on a reply: open the conversation it joins (its host's) and focus its box, with an
	 * @mention of a side reply's author.
	 */
	function replyTo(r: Reply) {
		if (!canWrite) return;
		const intent = replyIntent(layout, r, member);
		const o = openHosts[intent.host];
		setOpen(intent.host, { shown: true, target: o?.target ?? null });
		prefill[intent.host] = intent.mention ?? '';
	}

	/**
	 * The side replies the open conversations have loaded this visit, by name: `q` and "In reply
	 * to" look there, and their authors join the member tags batch. A conversation reports none
	 * while it loads; what it reported before is kept.
	 */
	let sideKnown = $state.raw<{ key: string; byName: ReadonlyMap<string, Reply> }>({
		key: '',
		byName: new Map()
	});
	const sideReplies = $derived(sideKnown.key === repliesPath ? [...sideKnown.byName.values()] : []);

	function noteSide(t: Thread, rs: readonly Reply[]) {
		const key = repliesSubpath(t.ref);
		if (!rs.length || sideKnown.key !== key) return;
		const known = sideKnown.byName;
		if (rs.every((r) => known.get(r.shortname) === r)) return;
		sideKnown = { key, byName: new Map([...known, ...rs.map((r) => [r.shortname, r] as const)]) };
	}

	/** A loaded reply by name: the main list's, then the conversations'. */
	function loadedReply(name: string): Reply | null {
		return (
			replies.find((r) => r.shortname === name) ??
			(sideKnown.key === repliesPath ? sideKnown.byName.get(name) : undefined) ??
			null
		);
	}

	/** The top of the thread: no record, nothing new, a link, or a visitor. */
	const TOP: OpeningPoint = { window: FIRST_WINDOW, anchor: null, side: null };

	function begin(
		key: string,
		t: Thread,
		opening: OpeningPoint,
		base: number | null | undefined,
		linked = false,
		firstNew: Visit['firstNew'] = null
	) {
		const size = pageSize;
		const qPage = pageFromQuery(queryPage, knownCount);
		// Numbered pages: one page, the one `?page=` names (held to the pages there are), else the
		// opening point's; no fold. In window mode, an explicit `?page=2+` opens on that exact page
		// so crawlers and visitors see the same slice of replies as the server/snapshot.
		const o = paged
			? pagedOpening(opening, queryPage, knownCount, size)
			: qPage !== null && qPage > 1
				? { window: pageWindow(qPage), anchor: null, side: null }
				: opening;
		visit = {
			key,
			seq: ++visits,
			win: o.window,
			anchor: o.anchor,
			unfolded: paged || (qPage !== null && qPage > 1),
			scrolled: o.anchor === null,
			base,
			side: o.side,
			firstNew,
			startPage: paged ? o.window.start + 1 : undefined
		};
		opened = {
			key,
			hosts: o.side ? { [o.side.host]: { shown: true, target: o.side.reply } } : {}
		};
		prefill = {};
		sideKnown = { key, byName: new Map() };
		passed.clear();
		wroteRun = 0;
		// a link lands once its jump does; else at the opening point, or the top of the window (the
		// thread's top, or its page's)
		landing = linked ? null : (o.anchor ?? earlierCount(o.window, size));
		rangeFrom = null;
		landedAt = -Infinity;
		pageLanding = null;
		if (paged) holdQueryTo(o.window.start + 1);
		quoteOf = null;
		// Opening a thread creates the member's record, also before `base` is known: the writer
		// takes the record the visit read (`know`), or looks it up when it writes first, and never
		// lowers its `seen`.
		see(t, 0);
	}

	/**
	 * What deciding where a visit opens waits for, started from the URL before the thread is in:
	 * the member's record looked up by the thread's path (`readAt`), and the fresh index a member
	 * opening at their first unread waits for (null: none asked for). Used once, by the decision;
	 * past EARLY_MAX_AGE_MS (a slow thread, a retry after it failed) they are read again then.
	 */
	interface Early {
		key: string;
		user: string | null;
		at: number;
		reads: ReturnType<typeof readAt> | null;
		index: Promise<void> | null;
	}
	let early: Early | null = null;
	const EARLY_MAX_AGE_MS = 10_000;
	/** The thread (`repliesPath`) the decision below last started for. */
	let deciding = '';

	function prepare(
		key: string,
		user: string | null,
		linked: boolean,
		q: Cached<unknown> | null
	): Early {
		const e = early;
		if (e && e.key === key && e.user === user && performance.now() - e.at < EARLY_MAX_AGE_MS)
			return e;
		early = {
			key,
			user,
			at: performance.now(),
			reads: user ? readAt(user, key) : null,
			// joins the index's first fetch when it was just created, else fetches it again
			index: user && !linked && q ? q.refresh() : null
		};
		return early;
	}

	/**
	 * A `?page=` past page 1 waits for the reply count (the index) before its page is fetched or
	 * the visit opens, so one past the end is never asked for.
	 */
	const pageWaitsForCount = () =>
		knownCount === Infinity && (pageFromQuery(queryPage, Infinity) ?? 1) > 1;

	// The URL names the thread before it is read: start what its visit waits for. A visit that
	// opens at the top (a visitor's, or a link's) shows the first page (or the one `?page=` names):
	// start it too.
	$effect(() => {
		const key = repliesPath;
		const r = ref;
		const user = member;
		const linked = target !== '';
		const q = indexQ;
		const orphans = orphansKey;
		const size = pageSize;
		if (!key || !r || decided || deciding === key) return;
		untrack(() => {
			prepare(key, user, linked, q);
			if ((user && !linked) || pageWaitsForCount()) return;
			const first = (pageFromQuery(queryPage, knownCount) ?? 1) - 1;
			void replyPageEntry(r, first, orphans, size);
		});
	});

	// Decides where a thread opens: a member waits for their record and a fresh index; a visitor,
	// or a link to a post, opens at once (a member's record is read alongside).
	$effect(() => {
		const key = repliesPath;
		const t = thread;
		const user = member;
		const linked = target !== '';
		const q = indexQ;
		if (!key || !t || deciding === key || visit?.key === key) return;
		deciding = key;
		untrack(() => {
			const k = threadKey(t);
			const pre = prepare(key, user, linked, q);
			early = null;
			const reads = pre.reads;
			// the record by path is kept only if it is this thread's (its key); else by key
			const recP: Promise<ReadRecord | null> | null =
				user && reads && k
					? reads.forKey(k).then(
							(rec) => {
								know(user, t, rec);
								return rec;
							},
							() => null
						)
					: null;
			if (linked || !recP) {
				const open = () => {
					begin(key, t, TOP, recP ? undefined : null, linked);
					const seq = visits;
					void recP?.then((rec) => {
						const v = visit;
						if (v && v.key === key && v.seq === seq) visit = { ...v, base: rec?.seen ?? null };
					});
				};
				if (!pageWaitsForCount()) return open();
				void (q ? q.refresh() : Promise.resolve()).then(() => {
					if (repliesPath === key && visit?.key !== key) open();
				});
				return;
			}
			const indexP = pre.index ?? (q ? q.refresh() : Promise.resolve());
			void Promise.all([recP, indexP]).then(([rec]) => {
				if (repliesPath !== key || visit?.key === key) return;
				const l = layout;
				const r = rec ?? undefined;
				begin(
					key,
					t,
					l ? openingFor(l, r, pageSize) : TOP,
					rec?.seen ?? null,
					linked,
					l ? firstNewOf(l, r, linked) : null
				);
			});
		});
	});

	// ── Reading: the replies passed this visit, and the run of them `seen` becomes.
	/** Passed this visit: main replies, side replies, and a passed line's side replies. */
	const passed = new SvelteSet<string>();
	/** The largest `seen` handed to the writer this visit (bookkeeping, not reactive). */
	let wroteRun = 0;

	function pass(t: Thread, names: readonly string[]) {
		if (visit?.key !== repliesSubpath(t.ref)) return;
		for (const n of names) passed.add(n);
	}

	/**
	 * The main-list index this visit landed at (the top, the opening point, a link's target):
	 * passing a main reply below it passes what lies between (`passedThrough`). Null while a
	 * link's jump hasn't landed.
	 */
	let landing: number | null = null;
	/**
	 * Where the last main pass since the landing reached (a main index; null: none yet): a pass
	 * passes only the closed lines from there down (`passedThrough`), so a line passed earlier
	 * keeps a side reply posted under it later unread until it is scrolled past again.
	 */
	let rangeFrom: number | null = null;
	/** When the page last scrolled itself to a landing (`performance.now()`). */
	let landedAt = -Infinity;
	/** How long after such a scroll a post leaving through the top was moved by it, not passed. */
	const LANDING_SETTLE_MS = 500;

	/**
	 * The page is scrolling itself to where the visit or a link lands (or just did): a post that
	 * leaves through the top meanwhile doesn't count as passed (PostItem, SideLine).
	 */
	function settling(): boolean {
		const cur = visit;
		if (!cur || cur.key !== repliesPath || !cur.scrolled) return true;
		if (target && (jumpPhase === null || jumpPhase === 'locating' || jumpPhase === 'loading'))
			return true;
		if (pageLanding?.key === repliesPath) return true; // a numbered page still coming in
		return performance.now() - landedAt < LANDING_SETTLE_MS;
	}

	/**
	 * A main reply passed: with it, the main replies between the landing point and it, and the
	 * closed lines between the last pass and it.
	 */
	function passMain(t: Thread, name: string) {
		const l = layout;
		if (!l || visit?.key !== repliesSubpath(t.ref)) return pass(t, [name]);
		const open = new Set(Object.keys(openHosts).filter((h) => openHosts[h].shown));
		const shownNames = shown.map((x) => x.r.shortname);
		pass(t, passedThrough(l, name, { shown: shownNames, landing, from: rangeFrom, open }));
		rangeFrom = l.mainIndex.get(name) ?? rangeFrom;
	}

	/** A closed line scrolled by: its side replies as of now (deleted ones too) are passed. */
	function passLine(t: Thread, host: string) {
		pass(
			t,
			(layout?.sides.get(host) ?? []).map((x) => x.shortname)
		);
	}

	// Nothing is written until `base` is known (the record as it was when the visit began).
	$effect(() => {
		const cur = current;
		const l = layout;
		const t = thread;
		if (!cur || !l || !t || cur.base === undefined) return;
		const base = cur.base ?? 0;
		// the member's own replies count as passed (their own side reply is never news to them)
		const run = seenRun(l, passed, base, member);
		if (run <= Math.max(base, wroteRun)) return;
		wroteRun = run;
		see(t, run);
	});

	// Replies: a contiguous window of `pageSize`-reply pages of the main list, oldest first
	// (replyWindow.ts). Only the window is mounted; each page is cached and refreshed live.
	function replyPageEntry(r: PostRef, i: number, orphans: string, size: number = pageSize) {
		const path = repliesSubpath(r);
		const adopt = orphans ? orphans.split(',') : [];
		return cached(`replies:${path}:${size}:${i}:${orphans}`, [path], () =>
			listReplies(r, { offset: i * size, limit: size, main: { adopt } })
		);
	}
	const decided = $derived(current !== null);
	const pages = $derived.by(() => {
		const t = thread;
		const orphans = orphansKey;
		const size = pageSize;
		return t && decided ? windowPages(win).map((i) => replyPageEntry(t.ref, i, orphans, size)) : [];
	});
	// What the window shows: only its pages loaded without a gap count (a later page resolving
	// first waits), and the replies before the anchor (or before the window) fold.
	const view = $derived(
		windowView<Reply>(
			win,
			pages.map((p) => p.data?.items),
			{ anchor: current?.anchor ?? null, unfolded: current?.unfolded ?? true },
			pageSize
		)
	);
	const replies = $derived(view.replies);
	const shown = $derived(view.shown);
	const before = $derived(view.before);
	const firstPage = $derived(pages[0]);

	// ── The page's head ($lib/seo draws it, in every layout): the thread, its author's name (read
	// with the authors' profiles, primed below), its replies (and loaded side replies), Q&A
	// accepted answer, and current page number — matching the server/snapshot JSON-LD.
	function replyToCommentInput(r: Reply, sides: readonly Reply[] = []): CommentInput {
		const prof = cachedProfile(r.owner);
		const editedIso = r.body.edited_at ? new Date(r.body.edited_at) : null;
		return {
			shortname: r.shortname,
			text: excerptOf(r.body.body, COMMENT_TEXT_MAX),
			author: { shortname: r.owner, name: prof?.data?.displayname ?? '' },
			published: r.createdAt.toISOString(),
			...(editedIso && !Number.isNaN(editedIso.getTime())
				? { modified: editedIso.toISOString() }
				: {}),
			...(sides.length ? { comments: sides.map((s) => replyToCommentInput(s)) } : {})
		};
	}
	const seoComments = $derived.by((): CommentInput[] => {
		const sideByHost: Record<string, Reply[]> = Object.create(null);
		for (const sr of sideReplies) {
			if (sr.body.deleted || !sr.body.parent) continue;
			(sideByHost[sr.body.parent] ??= []).push(sr);
		}
		return replies
			.filter((r) => !r.body.deleted)
			.map((r) => replyToCommentInput(r, sideByHost[r.shortname] ?? []));
	});
	const seoAccepted = $derived.by((): CommentInput | null => {
		const acc = qa ? acceptedQ?.data : null;
		if (!acc || acc.body.deleted) return null;
		const sides = sideReplies.filter((sr) => !sr.body.deleted && sr.body.parent === acc.shortname);
		return replyToCommentInput(acc, sides);
	});
	const seoPageNum = $derived(paged ? win.start + 1 : (pageFromQuery(queryPage, knownCount) ?? 1));
	useSeo(() => ({
		kind: 'thread',
		path: here,
		thread: thread && !thread.body.deleted ? thread : null,
		missing: threadQ?.data === null || !!thread?.body.deleted,
		comments: indexQ?.data ? indexQ.data.filter((r) => !r.deleted).length : null,
		author: authorQ?.data?.displayname || null,
		loadedComments: seoComments,
		qa,
		acceptedReply: seoAccepted,
		page: seoPageNum
	}));
	/** Every reply, side replies included (the heading and the byline). */
	const total = $derived(layout?.order.length ?? 0);
	/** Main-list replies after the shown pages ("Load more (N left)"). */
	const later = $derived(laterThanShown(win, view.loadedPages, layout?.main.length ?? 0, pageSize));
	/** A page of the window after the shown ones is still missing (loading, or failed). */
	const gap = $derived(view.loadedPages < pages.length);
	const gapLoading = $derived(pages.slice(view.loadedPages).some((p) => p.loading));
	const showMore = $derived(gap ? view.loadedPages > 0 : later > 0);

	// ── Member tags: one /badges query for the authors of the loaded posts (primeBadges skips
	// anyone cached and fresh). The first one waits for the whole first window (and the accepted
	// answer), so the byline's chips don't cost a query of their own; until then the chips wait.
	// Their entries stay fresh for 10 minutes; after that a revisit, more posts or a refocus
	// (below) refresh them all with one query again, never one per author.
	/** The thread (`repliesPath`) whose first window has been primed. */
	let badgesFor = $state('');
	setMemberTagsGate({
		get open() {
			return badgesFor !== '' && badgesFor === repliesPath;
		}
	});
	const settled = (q: Cached<unknown> | null | undefined) =>
		!q || q.data !== undefined || !q.loading;
	/** Who wrote the loaded posts: the starter, the accepted answer's author, each reply's. */
	const authors = $derived([
		thread?.owner ?? '',
		acceptedQ?.data?.owner ?? '',
		...replies.map((r) => r.owner),
		...sideReplies.map((r) => r.owner)
	]);
	// ── Earned ranks: while they are on, the same authors' points (their post counts and accepted
	// answers, one batch each per scope; primeRanks skips those read in the last minutes) with
	// the same timing as the tags. Off: nothing is read.
	const rankSchemas = $derived(ranksShown(settings?.ranks) ? qaSchemas(settings) : null);
	const rankScopes = $derived(settings ? session.access.scopes : []);
	function primeAuthorRanks(users: string[]): void {
		const schemas = rankSchemas;
		const scopes = rankScopes;
		if (schemas) untrack(() => primeRanks(users, scopes, schemas, session.user?.shortname ?? null));
	}
	// `.pre`: runs before the new posts mount, so their chips find the batch already on its way.
	$effect.pre(() => {
		const key = repliesPath;
		const t = thread;
		if (!key || !t || !decided) return;
		const accepted = acceptedQ;
		const first = untrack(() => badgesFor) !== key;
		if (first && !(pages.every(settled) && settled(accepted))) return;
		void primeBadges(authors);
		primeAuthorRanks(authors);
		if (first) badgesFor = key;
	});
	// ── Profiles (avatars, names): the authors plus the names on the shown side lines, in one
	// query as soon as they are known; primeProfiles skips those read in the last minutes. Not
	// gated like the tags: `.pre` already runs before the new posts' avatars ask on their own.
	const profileUsers = $derived([
		...authors,
		...(layout ? shown.flatMap(({ r }) => lineSummary(layout, r.shortname, null)?.names ?? []) : [])
	]);
	$effect.pre(() => {
		const users = profileUsers;
		untrack(() => void primeProfiles(users));
	});
	// Back in the tab after a while: the chips' entries are past their max age; one batch for
	// all of them (it replaces the per-entry refetches the refocus scheduled). Likewise the
	// profiles past theirs, read before the avatars' scheduled refetches run.
	onMount(() =>
		onRefocus(() => {
			void primeProfiles(profileUsers);
			if (badgesFor !== '' && badgesFor === repliesPath) {
				void primeBadges(authors);
				primeAuthorRanks(authors);
			}
		})
	);

	/** "Load more": the next page, or a retry of a missing page of the window. */
	function loadMore() {
		if (!gap) return setWindow(loadLater(win));
		for (const p of pagesToRetry(pages, view.loadedPages)) void p.refresh();
	}

	/** Set when "Show earlier replies" reveals every reply: the first one gets the focus. */
	let revealFocus = $state<string | null>(null);
	/**
	 * The page before the window that "Show earlier replies" is fetching. The window takes it
	 * only once it is in: until then the window's first page would have no data, and nothing
	 * after it could show (windowView counts only the pages loaded from the window's start).
	 */
	let earlier = $state<{ key: string; page: number } | null>(null);
	const earlierQ = $derived.by(() => {
		const e = earlier;
		const t = thread;
		return e && t && e.key === repliesPath ? replyPageEntry(t.ref, e.page, orphansKey) : null;
	});

	function unfold() {
		const v = visit;
		const t = thread;
		if (!v || !t || v.key !== repliesPath || earlier) return;
		if (win.start === 0) {
			visit = { ...v, unfolded: true };
			revealFocus = repliesPath;
			return;
		}
		const entry = replyPageEntry(t.ref, win.start - 1, orphansKey);
		if (entry.error && !entry.loading) void entry.refresh();
		earlier = { key: repliesPath, page: win.start - 1 };
	}

	$effect(() => {
		const q = earlierQ;
		const e = earlier;
		if (!q || !e) return;
		if (q.data !== undefined) {
			untrack(() => {
				earlier = null;
				const v = visit;
				if (!v || v.key !== e.key || v.win.start !== e.page + 1) return; // a jump moved it
				visit = { ...v, unfolded: true, win: loadEarlier(v.win) };
				if (e.page === 0) revealFocus = e.key;
			});
		} else if (q.error && !q.loading) {
			untrack(() => {
				earlier = null;
				toast.error($_('front.load_failed'), { description: q.error?.message });
			});
		}
	});

	$effect(() => {
		if (revealFocus === null || revealFocus !== repliesPath) return;
		const first = shown[0];
		if (!first || first.n !== 1) return; // the first page is not in yet
		untrack(() => {
			revealFocus = null;
			void tick().then(() => focusPost(document.getElementById(first.r.shortname) ?? undefined));
		});
	});

	const canReply = $derived(!!thread && session.isMember && session.access.canReply(catOf(thread)));
	const canWrite = $derived(
		canReply && !!thread && canReplyTo(thread, session.access.canModerate(catOf(thread)))
	);
	const loginHref = $derived(
		href(`/login?next=${encodeURIComponent(page.url.pathname + page.url.search)}`)
	);
	const typeLabel = $derived(postType ? pickText(postType.label, i18n.locale) : '');

	// ── Links to a post (`#<shortname>`, e.g. from notifications or a quote): once the index and
	// the first page are in, place the reply with the index (locateReply), move the window to its
	// page (its host's, for a side reply, whose conversation then opens at it), and scroll.
	const target = $derived.by(() => {
		const h = page.url.hash.slice(1);
		try {
			return decodeURIComponent(h);
		} catch {
			return h;
		}
	});
	let jump = $state<{ key: string; phase: JumpPhase } | null>(null);
	const jumpKey = $derived(thread && target && decided ? `${repliesPath}#${target}` : '');
	const jumpPhase = $derived(jump && jump.key === jumpKey ? jump.phase : null);
	/** A jump to a side reply: its host, and what the conversation reported (null: not yet). */
	let sideJump = $state<{ key: string; name: string; host: string; found: boolean | null } | null>(
		null
	);
	const jumpSide = $derived(sideJump && sideJump.key === jumpKey ? sideJump : null);
	/**
	 * Numbered pages: the page after a jump's own, and the post the jump needs on it (the reply,
	 * or a side reply's host). The index and the page's query both sort by `created_at` alone, so
	 * replies made in the same millisecond may fall on either side of a page boundary between
	 * them (the window mode loads that page too, for the same reason): when the jump's page comes
	 * in without its post, the next one is looked at before the jump gives up.
	 */
	let jumpNext = $state<{ key: string; post: string; page: number } | null>(null);

	function scrollToPost(id: string, focus = false) {
		void tick().then(() => {
			const el = document.getElementById(id);
			if (!el) return;
			el.scrollIntoView({ block: 'start' });
			landedAt = performance.now();
			if (focus) el.focus({ preventScroll: true });
		});
	}

	/** The timeline's posts: the opening post, then the main replies (none without a main reply). */
	const timeline = $derived(
		thread && layout && layout.main.length > 0 ? timelinePosts(thread, layout) : null
	);

	/** A timeline key jump on its way: its post lands without taking the focus (the slider keeps it). */
	let keyJump: string | null = null;

	/**
	 * A jump from the timeline: the hash is replaced with the post's (no history entry), and the
	 * link jump below takes it from there. The post the hash already names is scrolled to here. A
	 * jump made with the slider's keys leaves the focus on the slider; a pointer jump focuses the
	 * post, as a link does.
	 */
	function jumpTo(name: string, by: JumpBy) {
		const focus = by === 'pointer';
		if (target === name) return scrollToPost(name, focus);
		keyJump = focus ? null : name;
		void goto(
			href(
				(threadUrl({ category: catKey, shortname }) +
					page.url.search +
					'#' +
					encodeURIComponent(name)) as `/${string}`
			),
			{ replaceState: true, noScroll: true, keepFocus: true }
		);
	}

	// A link into the fold shows the folded replies (a side reply: when its host is folded).
	$effect(() => {
		const name = target;
		const cur = current;
		if (!name || !cur || cur.unfolded) return;
		const post = layout?.hostOf.get(name) ?? name;
		if (view.folded.some((r) => r.shortname === post)) {
			untrack(() => (visit = { ...cur, unfolded: true }));
		}
	});

	$effect(() => {
		const key = jumpKey;
		const t = thread;
		const name = target;
		if (!key || !t) return;
		const side = jumpSide;
		// A side reply's conversation mounts under its host: wait for its report while the host
		// is on screen (or folded, about to be).
		const hostIn =
			!!side &&
			(shown.some((x) => x.r.shortname === side.host) ||
				view.folded.some((r) => r.shortname === side.host));
		// the opening post is always shown; on numbered pages, above page 1 only
		const opening = name === t.shortname && (!paged || win.start === 0);
		// numbered pages: the page after the jump's, while it may still hold the jump's post
		const next = paged && jumpNext?.key === key ? jumpNext : null;
		const nextQ = next ? replyPageEntry(t.ref, next.page, orphansKey) : null;
		const step = jumpStep({
			phase: jump?.key === key ? jump.phase : null,
			found: opening || shown.some((x) => x.r.shortname === name) || side?.found === true,
			firstLoaded: !!pages[0]?.data && layout !== null,
			windowLoading:
				pages.some((p) => p.loading) ||
				(!!side && side.found === null && hostIn) ||
				!!nextQ?.loading
		});
		if (step === 'missing' && next && nextQ?.data?.items.some((r) => r.shortname === next.post)) {
			// it sorted onto the next page: the jump goes on there
			untrack(() => {
				jumpNext = null;
				setWindow(pageWindow(next.page + 1));
				void replacePage(next.page + 1, () => untrack(() => jumpKey) === key);
			});
			jump = { key, phase: 'loading' };
			return;
		}
		if (next && (step === 'scroll' || step === 'missing')) jumpNext = null;
		if (step === 'scroll') {
			jump = { key, phase: 'done' };
			const l = untrack(() => layout);
			const at = name === t.shortname ? 0 : l ? placeOf(l, name)?.main : undefined;
			landing = at ?? landing ?? 0;
			rangeFrom = null;
			// the conversation has scrolled to its reply and focused it already; a timeline key jump
			// leaves the focus on the slider
			if (!side) scrollToPost(name, keyJump !== name);
			keyJump = null;
		} else if (step === 'missing') {
			jump = { key, phase: 'missing' };
			if (landing === null) {
				landing = 0;
				rangeFrom = null;
			}
		} else if (step === 'locate') {
			jump = { key, phase: 'locating' };
			untrack(() => void locate(t, name, key));
		}
	});

	async function locate(t: Thread, name: string, key: string) {
		const q = indexQ;
		// Numbered pages: the opening post, not shown past page 1, sits above page 1 (the window
		// mode shows it always, so never asks).
		const p =
			name === t.shortname
				? { page: 0, host: null }
				: await locateReply(
						() => untrack(() => layout),
						() => (q ? q.refresh() : Promise.resolve()),
						name,
						untrack(() => pageSize)
					).catch(() => null);
		if (untrack(() => jumpKey) !== key) return;
		if (p === null) {
			jump = { key, phase: 'missing' };
			return;
		}
		// Numbered pages: the reply's page alone, named by `?page=` (the URL's entry replaced).
		const paging = untrack(() => paged);
		setWindow(
			paging
				? pageWindow(p.page + 1)
				: placeWindow(
						untrack(() => win),
						p.page
					)
		);
		// numbered pages: the next page is fetched too, in case the post sorted onto it (jumpNext)
		const next =
			paging && name !== t.shortname && p.page + 1 < untrack(() => pageTotal) ? p.page + 1 : null;
		if (paging) {
			pageLanding = null;
			jumpNext = next === null ? null : { key, post: p.host ?? name, page: next };
			void replacePage(p.page + 1, () => untrack(() => jumpKey) === key);
		}
		// Its pages may be cached from before the reply (or its host) existed: refetch them.
		const orphans = untrack(() => orphansKey);
		for (const i of paging && next === null ? [p.page] : [p.page, p.page + 1]) {
			const entry = replyPageEntry(t.ref, i, orphans);
			if (entry.data !== undefined && !entry.loading) void entry.refresh();
		}
		jump = { key, phase: 'loading' };
		if (p.host === null) return;
		const host = p.host;
		sideJump = { key, name, host, found: null };
		// The conversation reports each target once: to land on the reply it opened at before,
		// clear its target and let that settle first.
		if (untrack(() => openHosts[host]?.target) === name) {
			setOpen(host, { shown: true, target: null });
			await tick();
			if (untrack(() => jumpKey) !== key) return;
		}
		setOpen(host, { shown: true, target: name });
	}

	// Numbered pages: a URL without a hash (a page change drops it; Back to an entry without one)
	// ends the last link's jump, so a later link to the same post jumps again: its page may no
	// longer be the one shown.
	$effect(() => {
		if (!paged || target !== '') return;
		untrack(() => {
			if (jump) jump = null;
			if (sideJump) sideJump = null;
			if (jumpNext) jumpNext = null;
		});
	});

	/** A conversation's target is in (found) or can't come in: the jump to it ends. */
	function arrived(name: string, found: boolean) {
		landedAt = performance.now(); // it scrolled itself to its reply
		const side = sideJump;
		if (side && side.key === jumpKey && side.name === name && side.found === null) {
			sideJump = { ...side, found };
		}
	}

	// Opening at the first unread reply: scroll to it once its page is in (null: it is gone, or
	// the window moved on; stay put).
	$effect(() => {
		const cur = current;
		if (!cur || cur.scrolled || cur.anchor === null) return;
		const at = view.anchorReply;
		if (at === undefined) return;
		untrack(() => {
			visit = { ...cur, scrolled: true };
			if (at) scrollToPost(at.shortname);
		});
	});

	// ── Numbered pages (`paged`): the window is the one page shown, page N its page N - 1.
	type PageLanding = 'top' | 'first' | 'last';
	/**
	 * Where a page change lands once its page is in: 'top' scrolls to its first post (the opening
	 * post on page 1), 'first' / 'last' focus its first or last post (`j`/`k` across a page's edge).
	 */
	let pageLanding = $state<{ key: string; page: number; at: PageLanding } | null>(null);

	/**
	 * Shows page `n`, landing as `at` says once it is in (null: where the page stands). Like a
	 * link's target, its top is where passing a reply passes those above it, unless the page is
	 * entered at its last post (`landingOnPage`). The URL is the caller's to change.
	 */
	function showPage(n: number, at: PageLanding | null) {
		const v = visit;
		if (!v || v.key !== repliesPath) return;
		const w = pageWindow(n);
		// an opening point still waiting for its page is dropped
		visit = { ...v, win: w, anchor: null, scrolled: true };
		landing = landingOnPage(n, at, pageSize);
		rangeFrom = null;
		pageLanding = at ? { key: v.key, page: n, at } : null;
	}

	/** The thread's URL naming page `n` (`?page=n`, the URL's other parameters kept), then `hash`. */
	function pageHref(n: number, hash: string) {
		const kept = [...page.url.searchParams].filter(([k]) => k !== 'page');
		const q = new URLSearchParams([...kept, ['page', String(n)]]).toString();
		return href((threadUrl({ category: catKey, shortname }) + `?${q}` + hash) as `/${string}`);
	}

	/**
	 * Page `n` (held to the pages) as a history entry, `?page=n`, keeping the focus and the
	 * scroll: the page lands itself once it is in (`at`: j/k focus its first or last post).
	 */
	function goToPage(n: number, at: PageLanding = 'top') {
		const cur = current;
		if (!paged || !cur || !Number.isFinite(n)) return;
		const to = Math.min(Math.max(1, Math.floor(n)), pageTotal);
		const from = cur.win.start + 1;
		showPage(to, at);
		if (to !== from) void goto(pageHref(to, ''), { keepFocus: true, noScroll: true });
	}

	/**
	 * `?page=` names page `n`, in place of the URL's entry: where a link's jump went, or the last
	 * page a `?page=` past the end was held to. It waits for a navigation under way (the link into
	 * the thread): starting one now would abort it. `still` says whether it is still wanted then.
	 */
	async function replacePage(n: number, still: () => boolean) {
		await navigating.complete?.catch(() => {});
		if (!still() || untrack(() => win).start !== n - 1) return;
		if (page.url.searchParams.get('page') === String(n)) return;
		await goto(pageHref(n, page.url.hash), { replaceState: true, keepFocus: true, noScroll: true });
	}

	/** Numbered pages: a `?page=` past `count` names page `count` instead (the URL's entry replaced). */
	function holdQueryTo(count: number) {
		const key = repliesPath;
		if ((pageFromQuery(queryPage, Infinity) ?? 0) > count)
			void replacePage(count, () => untrack(() => current?.key) === key);
	}

	$effect(() => {
		const pl = pageLanding;
		if (!pl) return;
		const cur = current;
		if (!cur || cur.key !== pl.key || cur.win.start !== pl.page - 1) {
			untrack(() => (pageLanding = null)); // the window moved on (a jump, another page)
			return;
		}
		if (view.loadedPages < 1) return; // its page is still coming in
		// its first post: the opening post on page 1, else its first reply (by name, so a view
		// that shows the opening post on every page still lands on the page)
		const first = pl.page === 1 ? (thread?.shortname ?? null) : (shown[0]?.r.shortname ?? null);
		untrack(() => {
			pageLanding = null;
			if (pl.at === 'top') {
				if (first) scrollToPost(first);
				return;
			}
			void tick().then(() => {
				const els = postEls();
				const top = first ? document.getElementById(first) : null;
				focusPost(pl.at === 'last' ? els.at(-1) : (top ?? els[0]));
				landedAt = performance.now();
			});
		});
	});

	// Back / Forward between `?page=` entries (or a link to one) shows the page the URL names; a
	// URL without one names the page the visit opened on. The page's own changes move the window
	// before the URL, so they find nothing to do here.
	// SvelteKit scrolls: Back / Forward to where the reader was on that entry, a link to the top.
	// That scroll moves posts, it doesn't pass them. A page that isn't in yet (so had nothing to
	// restore onto) lands on its first post once it is; one restored part-way down passes only
	// what is seen from there (no landing to pass from).
	// A link to a post (a hash, not Back / Forward: e.g. the reply just posted, whose URL has no
	// `?page=`) is left to its jump, which shows the post's page: showing the visit's first page
	// meanwhile would flash it.
	$effect(() => {
		const q = queryPage;
		if (!paged) return;
		untrack(() => {
			const cur = current;
			if (!cur?.startPage) return;
			if (target && navigating.type !== 'popstate') return;
			const n = pageFromQuery(q, knownCount) ?? Math.min(cur.startPage, knownCount);
			if (n === cur.win.start + 1) return;
			showPage(n, null);
			landedAt = performance.now();
			if (navigating.type !== 'popstate') return;
			if (view.loadedPages < 1) pageLanding = { key: cur.key, page: n, at: 'top' };
			else landing = null;
		});
	});

	// A page past the last (the index came in late, replies removed since): the last page
	// instead, where the page stands, and a `?page=` that named it names the last page.
	$effect(() => {
		const cur = current;
		const count = knownCount;
		if (!paged || !cur || cur.win.start < count) return;
		untrack(() => {
			showPage(count, null);
			holdQueryTo(count);
		});
	});

	/**
	 * Bound to ReplyComposer. PostActions calls onquote('') for Reply (open and focus the reply
	 * box) and onquote('> text') for Quote, which also makes the reply link back to that post.
	 */
	function onquote(md: string, post: Thread | Reply | null) {
		if (md && post) quoteOf = post.shortname;
		quote = md;
	}

	// ── Follow (members): the button shows Following while followsThread holds.
	const followQ = $derived.by(() => {
		const u = member;
		const t = thread;
		const k = t ? threadKey(t) : '';
		return u && t && k ? cached(`follow:${u}:${k}`, [followsPath(u)], () => getFollow(u, t)) : null;
	});
	let followSaving = $state<{ key: string; want: boolean } | null>(null);
	/** dmart refused the member's follows: a forum not updated since before follows (review C1). */
	const followRefused = $derived(!!followQ?.error && needsForumUpdate(followQ.error));
	const following = $derived.by((): boolean | null => {
		if (followSaving && followSaving.key === repliesPath) return followSaving.want;
		const t = thread;
		const u = member;
		const rec = followQ?.data;
		return t && u && rec !== undefined ? followsThread(t, rec, u) : null;
	});

	async function toggleFollow() {
		const t = thread;
		const u = member;
		const q = followQ;
		const now = following;
		if (!t || !u || !q || now === null || followSaving) return;
		const want = !now;
		followSaving = { key: repliesPath, want };
		try {
			await setFollow(u, t, want ? 'following' : 'muted');
			invalidate(followsPath(u));
			// refresh() may hand back a fetch that started before the write: then fetch once more.
			await q.refresh();
			if (q.data === undefined || followsThread(t, q.data, u) !== want) await q.refresh();
			// no notification promised while the follow plugin is off (features.follow_alerts)
			const alerts = forum.settings?.features.follow_alerts === true ? '_alerts' : '';
			toast.success($_(`thread.${want ? 'followed' : 'unfollowed'}${alerts}`));
		} catch (e) {
			if (needsForumUpdate(e)) toast.error($_('upgrade.needed'));
			else
				toast.error($_('thread.follow_failed'), {
					description: e instanceof Error ? e.message : undefined
				});
		} finally {
			followSaving = null;
		}
	}

	// ── The keyboard (spec §6.7). The focused post is the one holding the keyboard focus.
	/** The `data-post` key of the accepted answer's copy under the question. */
	const ACCEPTED_KEY = ':accepted';
	let doc = $state<HTMLElement | null>(null);
	let focused = $state<{ key: string; post: string } | null>(null);
	const focusedPost = $derived(focused && focused.key === repliesPath ? focused.post : null);

	$effect(() => {
		const el = doc;
		if (!el) return;
		const onfocusin = (e: FocusEvent) => {
			const post =
				e.target instanceof Element ? e.target.closest<HTMLElement>('[data-post]') : null;
			focused = post?.dataset.post ? { key: repliesPath, post: post.dataset.post } : null;
		};
		// Checked after the move: switching windows keeps the focus where it was.
		const onfocusout = () =>
			setTimeout(() => {
				const a = document.activeElement;
				if (!(a instanceof Element) || !el.contains(a) || !a.closest('[data-post]')) focused = null;
			});
		el.addEventListener('focusin', onfocusin);
		el.addEventListener('focusout', onfocusout);
		return () => {
			el.removeEventListener('focusin', onfocusin);
			el.removeEventListener('focusout', onfocusout);
		};
	});

	/** The posts in DOM order (an open conversation's side replies too), none in a hidden region. */
	const postEls = () =>
		doc
			? [...doc.querySelectorAll<HTMLElement>('[data-post]')].filter(
					(el) => !el.closest('[hidden]')
				)
			: [];

	function focusPost(el: HTMLElement | undefined) {
		if (!el) return;
		el.focus({ preventScroll: true });
		el.scrollIntoView({ block: el.offsetHeight > window.innerHeight * 0.8 ? 'start' : 'nearest' });
	}

	function move(dir: 1 | -1) {
		// Numbered pages: while a page change lands (its page coming in, the old posts gone), the
		// keys wait for it rather than finding no post focused and leaving the thread.
		if (paged && pageLanding?.key === repliesPath && !(pages[0] && pageFailed(pages[0]))) return;
		const els = postEls();
		const i = focusedPost === null ? -1 : els.findIndex((el) => el.dataset.post === focusedPost);
		// Numbered pages: past the page's last post, `j` opens the next page; before its first, `k`
		// the previous one. A focused post that left with its page (Back / Forward) starts the
		// keys on the posts shown, as with none focused and no thread that way.
		const edge = paged ? jkPage(i < 0 ? null : i, els.length, dir, win.start + 1, pageTotal) : null;
		if (edge) return goToPage(edge.page, edge.at);
		const gone = paged && focusedPost !== null && i < 0;
		const m: JkMove = gone ? { kind: 'enter' } : jkMove(i < 0 ? null : i, els.length, dir, nb);
		if (m.kind === 'post') focusPost(els[m.index]);
		else if (m.kind === 'thread') void goto(href(m.url as `/${string}`));
		else if (m.kind === 'enter')
			focusPost(els.find((el) => el.getBoundingClientRect().bottom > 0) ?? els.at(-1));
	}

	/** The post a `data-post` key names: the question, the accepted answer's copy, or a reply. */
	function postFor(key: string): Thread | Reply | null {
		const t = thread;
		if (!t) return null;
		if (key === t.shortname) return t;
		if (key === ACCEPTED_KEY) return acceptedQ?.data ?? null;
		return loadedReply(key);
	}
	function quoteFocused() {
		const post = focusedPost === null ? null : postFor(focusedPost);
		if (!post || post.body.deleted || !canWrite) return;
		onquote(quoteMarkdown(post.body.body), post);
	}

	onMount(() => {
		const hidden = () => {
			if (document.visibilityState === 'hidden') flushReads();
		};
		document.addEventListener('visibilitychange', hidden);
		const off = useShortcuts({
			next: () => move(1),
			prev: () => move(-1),
			back: () => void goto(href(backUrl as `/${string}`))
		});
		return () => {
			document.removeEventListener('visibilitychange', hidden);
			off();
		};
	});

	// `r`, `q` and `f` exist for members only: for visitors the keys do nothing and pass through.
	$effect(() => {
		if (!member) return;
		return useShortcuts({
			reply: () => {
				if (canWrite) onquote('', null);
			},
			quote: quoteFocused,
			follow: () => void toggleFollow()
		});
	});

	const dateFmt = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
			dateStyle: 'medium',
			timeStyle: 'short'
		})
	);
	// One profile card (MentionCard on `doc`) and one reaction tooltip serve every post; the
	// editors keep their own card.
	const reactionTether = provideReactionTooltip();
	/** Who wrote each loaded post (the conversations' too), for "In reply to <name>". */
	function authorOf(name: string | null): string | null {
		if (!name || !thread) return null;
		if (name === thread.shortname) return thread.owner;
		const r = loadedReply(name) ?? acceptedQ?.data;
		return r && r.shortname === name ? r.owner : null;
	}

	// ── The view: the layout draws the page from this model (ThreadViewModel).
	/** The top bar's Back: the list the thread was opened from. */
	const backLink = $derived({ href: backUrl, label: backLabel });
	/** The top bar's Follow / Following (a member, and a thread follows can name). */
	const followButton = $derived(
		member && thread && threadKey(thread) && !followRefused
			? { following, busy: followSaving !== null, ontoggle: () => void toggleFollow() }
			: undefined
	);
	/** Numbered pages, for a `'pages'` layout (`model.pages`). */
	const threadPages: ThreadPages = {
		get page() {
			return win.start + 1;
		},
		get count() {
			return pageTotal;
		},
		goToPage: (n) => goToPage(n)
	};
	const model: ThreadViewModel = {
		get cat() {
			return cat;
		},
		get thread() {
			return thread;
		},
		get qa() {
			return qa;
		},
		get typeLabel() {
			return typeLabel;
		},
		get dateFmt() {
			return dateFmt;
		},
		get total() {
			return total;
		},
		get settingsReady() {
			return !!forum.settings;
		},
		get threadQ() {
			return threadQ;
		},
		get firstPage() {
			return firstPage;
		},
		get indexQ() {
			return indexQ;
		},
		get pagesLoading() {
			return pages.some((p) => p.loading);
		},
		get acceptedName() {
			return acceptedName;
		},
		get acceptedQ() {
			return acceptedQ;
		},
		acceptedKey: ACCEPTED_KEY,
		get shown() {
			return shown;
		},
		get before() {
			return before;
		},
		get decided() {
			return decided;
		},
		get replyLayout() {
			return layout;
		},
		get earlier() {
			return earlier;
		},
		get showMore() {
			return showMore;
		},
		get gapLoading() {
			return gapLoading;
		},
		get later() {
			return later;
		},
		get pages() {
			return paged ? threadPages : undefined;
		},
		get openHosts() {
			return openHosts;
		},
		get sideNames() {
			return sideNames;
		},
		get lineBase() {
			return current?.base ?? null;
		},
		get firstNew() {
			return current?.firstNew ?? null;
		},
		get member() {
			return member;
		},
		get signedIn() {
			return !!session.user;
		},
		get canReply() {
			return canReply;
		},
		get canWrite() {
			return canWrite;
		},
		get loginHref() {
			return loginHref;
		},
		get accessTiers() {
			return session.access.tiers;
		},
		get ReplyComposer() {
			return memberParts.ReplyComposer;
		},
		get partsFailed() {
			return memberParts.failed.length > 0;
		},
		get partsRetried() {
			return memberParts.retries > 0;
		},
		retryParts,
		reactionTether,
		get back() {
			return backLink;
		},
		get follow() {
			return followButton;
		},
		get prev() {
			return nb.prev;
		},
		get next() {
			return nb.next;
		},
		get jumpPhase() {
			return jumpPhase;
		},
		get repliesPath() {
			return repliesPath;
		},
		get timeline() {
			return timeline;
		},
		unfold,
		loadMore,
		toggle,
		hide,
		regionId,
		replyTo,
		onquote,
		authorOf,
		passMain,
		passLine,
		pass,
		settling,
		arrived,
		noteSide,
		jumpTo,
		quote: {
			get: () => quote,
			set: (v) => (quote = v)
		},
		quoteOf: {
			get: () => quoteOf,
			set: (v) => (quoteOf = v)
		},
		prefill: (host) => ({
			get: () => prefill[host],
			set: (v) => (prefill[host] = v)
		}),
		doc: {
			get: () => doc,
			set: (el) => (doc = el)
		}
	};
	/** The thread's own layout's view (null while its code loads: a skeleton). */
	const parts = $derived(threadParts(contentKey));
</script>

{#if parts}
	<parts.ThreadView {model} />
	{#if thread && !parts.ownsWaiting}
		<!-- a new member's own replies waiting for review (feature 8), unless the view places them -->
		<WaitingPosts category={thread.category} thread={thread.shortname} />
	{/if}
	{#if thread && replyPicker.active && replyPicker.scope === repliesPath && bulkParts.RepliesBulk}
		<bulkParts.RepliesBulk {thread} />
	{/if}
{:else}
	<ThreadSkeleton />
{/if}
