<!--
  A list page (spec §6.2 to §6.4, §6.7): the logic every layout's thread list shares. It draws
  the content layout's parts (listParts; layout themes spec §6.3): its ListHeading (Default's:
  the title, "New thread" for members from 768px up, the page's intro) and its ThreadTable of one
  of the three lists or of a category, then "Load more". Every
  pinned thread comes first on Latest (its first page asks for them) and on category pages.
  Members' rows are bold or show "N new" from their read records. `j`/`k` move the highlighted
  row (and the keyboard focus, onto its title),
  `o`/Enter open it. Opening a thread remembers the list (listMemory); coming back to it from that
  thread (Esc, Back) restores the loaded pages, the scroll position and the highlighted row.
  Following sends visitors to sign in. A quiet Top week, when Top is the home page, links to Latest.
  A member's mutes apply (quick wins §3): Latest and Top leave out ignored members' threads and
  muted categories, a category page the ignored members' threads; Following leaves them out of
  the threads its followed categories and tags bring (round 2), never out of the threads followed
  one by one. Following is read whole and shown 30 rows a page (followingSlice).
  The list waits for the member's mute list (a failed read is no mutes).
  Bulk moderation (round 3): on a category page (not beside another page), whoever moderates the
  category gets Select under the heading. It loads the toolbar (ThreadsBulk, on demand) and gives
  each row a checkbox (the layout's ThreadTable draws the `pick` snippet at the row's start);
  while selecting, a pointer click elsewhere on a row ticks it too instead of opening the thread
  (a keyboard Enter still opens it), shift-click ticking the range from the last row clicked. The
  selection lives here, so leaving the page clears it; a row that leaves the list (moved or
  deleted elsewhere) leaves the selection.
  Props: list (a list key, or { category } on a category page), children? (shown under the
  heading, above the table: a category's description and sub-forums), at? (the list's own address
  for the list memory; this page's by default), embedded? (false; true when the list sits beside
  another page, as Halqa's conversation list beside a thread: that page owns the keys and the
  window's scroll, so the list registers no keys, never scrolls the window, and remembers its
  pages whenever it is left, for its own page to find them).
-->
<script lang="ts" module>
	/** The "Load more" cursors each list had when a thread was opened from it, by list id. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, read on return only
	const savedCursors = new Map<string, number[]>();

	const THREAD_ROUTE = '/(front)/t/[cat]/[thread]';
</script>

<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';
	import LockIcon from '@lucide/svelte/icons/lock';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import Rows3Icon from '@lucide/svelte/icons/rows-3';
	import TrendingUpIcon from '@lucide/svelte/icons/trending-up';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import BulkCheck from '$lib/components/moderation/BulkCheck.svelte';
	import { bulkParts, loadBulkPart } from '$lib/components/moderation/bulkParts.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber, pickText } from '$lib/format';
	import { cachedFollowTopicsState, cachedTopicFollows } from '$lib/forum/followTopics';
	import {
		followingPage,
		followingSlice,
		latestPinnedFirst,
		pinnedFirst,
		TOP_WINDOW_DAYS,
		listFoot,
		topWeekPage,
		type ListKey
	} from '$lib/forum/lists';
	import { Picker } from '$lib/forum/admin/picker.svelte';
	import { listMutes, listMutesKey, type ListMutes } from '$lib/forum/mutes';
	import { primeProfiles } from '$lib/forum/profiles';
	import { fetchReads, joinedAt } from '$lib/forum/reads';
	import { needsForumUpdate } from '$lib/forum/upgrade';
	import {
		listThreads,
		THREADS_PAGE,
		threadStats,
		type LatestItem,
		type LatestPage
	} from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { useShortcuts } from '$lib/keyboard.svelte';
	import {
		categoryPath,
		followsPath,
		profilePath,
		readsPath,
		threadKey,
		threadUrl
	} from '$lib/model/paths';
	import type { Category, ReadRecord, Thread, TopicFollow } from '$lib/model/types';
	import { href, listUrl as listPath, loginUrl } from '$lib/nav';
	import { canonicalOrigin } from '$lib/model/seo';
	import { absoluteUrl, categoryPagePath, threadPath } from '$lib/seo/head';
	import { useSeo } from '$lib/seo/page.svelte';
	import { cached, onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { minuteClock } from '$lib/state/clock.svelte';
	import { neighbors, recallList, rememberList } from '$lib/state/listMemory.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { contentLayout } from '$lib/layouts/resolve';
	import ThreadTable from './ThreadTable.svelte';
	import type { TableItem } from './rowView';

	interface Props {
		list: ListKey | { category: Category };
		children?: Snippet;
		at?: string;
		embedded?: boolean;
	}

	let { list, children, at, embedded = false }: Props = $props();

	/** One page of any list; `next` is the cursor of the page after it (null: the end). */
	interface ListData {
		items: LatestItem[];
		next: number | null;
		/** Threads after this page, when the list knows its total (category pages). */
		remaining?: number;
	}

	interface Source {
		tags: string[];
		fetch: (cursor: number | null) => Promise<ListData>;
		/**
		 * Its pages start at a point of the timeline (Latest), not at an offset: a later
		 * page keeps its threads when the first page changes, so it can wait to be asked again.
		 */
		dated?: boolean;
	}

	const key = $derived(typeof list === 'string' ? list : null);
	const category = $derived(typeof list === 'string' ? null : list.category);
	const parts = $derived(
		listParts(contentLayout(pageLayout.forum, category, pageLayout.categories))
	);
	const needsMember = $derived(key === 'following');
	const pinnedOnTop = $derived(key === 'latest' || category !== null);

	const settings = $derived(forum.settings);
	/** Top is the forum's home page and has nothing this week: Latest is one link away. */
	const quietTopHome = $derived(
		key === 'top' && !category && settings?.home.default_view === 'top'
	);
	/** What the forum-wide lists query: the readable tiers, plus the categories roles read. */
	const scopes = $derived(settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	/**
	 * What this list leaves out for the member: ignored members' threads on a category page (its
	 * own page lists a muted category); both on Latest and Top, and on Following among the
	 * threads of followed categories and tags (never the threads followed one by one). Null while
	 * the member's mutes are read.
	 */
	const muted = $derived.by((): ListMutes | null => {
		const m = mutes.list;
		if (!m) return null;
		return listMutes(m, (k) => forum.category(k), { me: member, categories: !category });
	});
	const mutedKey = $derived(muted ? listMutesKey(muted) : '');
	/** This page's address: the list Esc returns to (`/` shows Latest, or Top, when the forum's home page is Top). */
	const listUrl = $derived(at ?? page.url.pathname);
	/** Read once: a list doesn't move between beside another page and on its own. */
	const beside = untrack(() => embedded);

	// Visitors have no Following: sign in first, then come back here.
	$effect(() => {
		if (needsMember && !session.user) {
			void goto(href(loginUrl(page.url.pathname, page.url.search)), { replaceState: true });
		}
	});

	// When the member joined: the bold titles need it. A join date never changes: no max age (its
	// tag still refetches it after the member's own profile edits).
	const joinedQ = $derived.by(() => {
		const user = member;
		return user
			? cached(`joined:${user}`, [profilePath(user)], () => joinedAt(user), {
					maxAgeMs: Infinity
				})
			: null;
	});
	const joined = $derived(joinedQ?.data);

	// Following (round 2): the member's category and tag follows, once "Update forum" brought them
	// (each cached read in a derived of its own, as joinedQ).
	const topicsStateQ = $derived(needsMember && member ? cachedFollowTopicsState() : null);
	const topicsQ = $derived.by(() => {
		const user = member;
		return user && topicsStateQ?.data === 'ready' ? cachedTopicFollows(user) : null;
	});
	/** Those follows; [] when the forum has none (or the read failed), null while they are read. */
	const topics = $derived.by((): readonly TopicFollow[] | null => {
		if (!needsMember) return [];
		const st = topicsStateQ;
		if (!st) return [];
		if (st.data === undefined) return st.error ? [] : null;
		if (st.data !== 'ready') return [];
		const q = topicsQ;
		if (!q) return null;
		return q.data ?? (q.error ? [] : null);
	});
	const topicsKey = $derived(
		(topics ?? []).map((f) => `${f.kind}:${f.target}:${f.since.getTime()}`).join(',')
	);

	const before = (cursor: number | null) => (cursor === null ? {} : { before: new Date(cursor) });
	const timeline = (p: LatestPage): ListData => ({
		items: p.items,
		next: p.next ? p.next.getTime() : null
	});
	const whole = (items: LatestItem[]): ListData => ({ items, next: null });

	async function categoryPage(c: Category, offset: number, m: ListMutes): Promise<ListData> {
		const r = await listThreads(c, { offset, mutes: m });
		const threads = [...r.pinned, ...r.threads];
		const stats = await threadStats(c, threads);
		const shown = offset + r.threads.length;
		return {
			items: threads.map((thread) => ({
				thread,
				stats: stats.get(thread.shortname) ?? { replies: 0, lastActivity: thread.createdAt }
			})),
			next: offset + THREADS_PAGE < r.total ? offset + THREADS_PAGE : null,
			remaining: Math.max(0, r.total - shown)
		};
	}

	/** Category pagination (?page=N): when a visitor/crawler opens `/c/<cat>?page=2`, start there. */
	const categoryPageNum = $derived.by(() => {
		if (!category || beside) return 1;
		const q = page.url.searchParams.get('page');
		if (!q || !/^\d+$/.test(q)) return 1;
		const n = Number(q);
		return Number.isInteger(n) && n > 1 ? n : 1;
	});
	const initialCursor = $derived(categoryPageNum > 1 ? (categoryPageNum - 1) * THREADS_PAGE : null);

	/** The list's cache id: what it shows depends on it alone (not on the join date). */
	const listId = $derived.by((): string | null => {
		if (!scopes.length || !muted) return null;
		const m = mutedKey ? `:${mutedKey}` : '';
		if (category) {
			const p = categoryPageNum > 1 ? `:p${categoryPageNum}` : '';
			return `threads:${categoryPath(category.tier, category.key)}${m}${p}`;
		}
		if (needsMember) {
			if (!member || topics === null) return null;
			return `${key}:${member}:${scopeKey}${m}${topicsKey ? `:t=${topicsKey}` : ''}`;
		}
		return `${key}:${scopeKey}${m}`;
	});

	const source = $derived.by((): Source | null => {
		const sc = scopes;
		const m = muted;
		if (!sc.length || !m) return null;
		const tags = [...sc];
		const c = category;
		if (c) {
			const path = categoryPath(c.tier, c.key);
			return { tags: [path], fetch: (offset) => categoryPage(c, offset ?? 0, m) };
		}
		const user = member;
		switch (key) {
			case 'latest':
				return {
					tags,
					fetch: (b) => latestPinnedFirst(sc, { ...before(b), mutes: m }).then(timeline),
					dated: true
				};
			case 'top':
				return { tags, fetch: () => topWeekPage(sc, new Date(), m).then(whole) };
			case 'following': {
				const id = listId;
				const followed = topics;
				if (!user || !id || !followed) return null;
				const read = () =>
					followingPage(user, sc, {
						topics: followed,
						categoryOf: (k) => forum.category(k),
						mutes: m
					});
				return {
					tags: [...tags, followsPath(user)],
					fetch: (offset) => followingSlice(id, offset ?? 0, read)
				};
			}
			default:
				return null;
		}
	});

	// ── Paging: the first page, then one more per "Load more" (each starts at the cursor its
	// predecessor returned). A write or a live event refetches the first page; a later page of a
	// timeline is only marked stale and refetches when the list asks again (Load more, coming
	// back), so it may show older counts meanwhile (a thread that moved up shows once: `items`
	// dedupes), and a row that has left the list (a deleted one) until then, or a refocus 30 s on. That is the trade-off for not
	// refetching every loaded page on every event. A later page of a category stays live: a new thread on the first page pushes one
	// to the next offset, which a page kept as it was would not show.
	let more = $state<{ id: string; cursors: number[] }>({ id: '', cursors: [] });
	const cursors = $derived(listId !== null && more.id === listId ? more.cursors : []);

	// Beside another page, the list starts with the pages its own page had loaded (its row for the
	// thread shown may be on one of them).
	let resumed = false;
	$effect(() => {
		const id = listId;
		if (!beside || resumed || !id) return;
		resumed = true;
		const saved = savedCursors.get(id);
		if (saved?.length) untrack(() => (more = { id, cursors: [...saved] }));
	});

	const pages = $derived.by(() => {
		const id = listId;
		const s = source;
		if (!id || !s) return [];
		return [initialCursor, ...cursors].map((c, idx) =>
			cached(
				idx === 0 ? id : `${id}:${c}`,
				s.tags,
				() => s.fetch(c),
				idx > 0 && s.dated ? { onInvalidate: 'mark' } : {}
			)
		);
	});
	const first = $derived(pages[0]);
	const last = $derived(pages.at(-1));
	const next = $derived(last?.data?.next ?? null);

	function loadMore() {
		if (!listId || next === null || cursors.includes(next)) return;
		more = { id: listId, cursors: [...cursors, next] };
	}

	const items = $derived.by(() => {
		const seen: Record<string, true> = {};
		const out: LatestItem[] = [];
		for (const p of pages) {
			for (const x of p.data?.items ?? []) {
				const u = threadUrl(x.thread);
				if (seen[u]) continue; // a live refresh of an earlier page may have moved a thread
				seen[u] = true;
				out.push(x);
			}
		}
		return pinnedOnTop ? pinnedFirst(out) : out;
	});

	// Category page SEO: publish page number + loaded threads for CollectionPage / ItemList JSON-LD.
	useSeo(() => {
		if (!category || beside) return null;
		const origin = canonicalOrigin(
			forum.settings?.seo,
			typeof location !== 'undefined' ? location.origin : ''
		);
		return {
			kind: 'category',
			path: categoryPagePath(category.key),
			page: categoryPageNum,
			items: items.slice(0, THREADS_PAGE).map((x) => ({
				name: x.thread.body.title,
				url: absoluteUrl(origin, threadPath(x.thread.category, x.thread.shortname))
			}))
		};
	});

	// The rows' avatars: their owners' profiles in one query (primeProfiles skips those read in
	// the last minutes). `.pre`: before the rows mount, so their avatars find it on its way; and
	// on refocus, before the avatars' own refetches run.
	const owners = $derived(items.map((x) => x.thread.owner));
	$effect.pre(() => {
		const users = owners;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(owners)));

	const foot = $derived(listFoot({ items: items.length, next: next !== null }));
	const showMore = $derived(
		foot === 'more' || (items.length > 0 && cursors.length > 0 && !!last?.loading)
	);

	// ── Read records of the threads on screen (members only), in one query. While a changed set
	// of threads is fetched, the previous records keep the rows as they were.
	const readKeys = $derived(
		member ? [...new Set(items.map((x) => threadKey(x.thread)).filter(Boolean))].sort() : []
	);
	const readsQ = $derived.by(() => {
		const user = member;
		const keys = readKeys;
		if (!user || !keys.length) return null;
		return cached(`reads:${user}:${keys.join(',')}`, [readsPath(user)], () =>
			fetchReads(user, keys)
		);
	});
	let lastReads = $state.raw<{ user: string; reads: Map<string, ReadRecord> } | null>(null);
	$effect(() => {
		const reads = readsQ?.data;
		const user = member;
		if (reads && user) lastReads = { user, reads };
	});
	const reads = $derived(
		readsQ?.data ?? (lastReads && lastReads.user === member ? lastReads.reads : null)
	);

	const tableItems = $derived<TableItem[]>(
		items.map((x) => ({ ...x, read: reads?.get(threadKey(x.thread)) }))
	);
	const urls = $derived(tableItems.map((x) => threadUrl(x.thread)));

	// ── Bulk moderation (round 3): the selection of this category's rows, by thread URL.
	const canBulk = $derived(!beside && !!category && session.access.canModerate(category));
	const picker = new Picker<Thread>();
	const bulkRows = () => tableItems.map((x, i) => ({ key: urls[i], item: x.thread }));
	// the rows on the page now: a ticked row that left the list leaves the selection, the others
	// keep their latest copy (a run reads whether a thread is already locked or pinned)
	$effect(() => {
		const rows = new Map(tableItems.map((x, i) => [urls[i], x.thread]));
		untrack(() => picker.sync(rows));
	});
	// the person no longer moderates here (their roles changed): no more selecting
	$effect(() => {
		if (!canBulk) untrack(() => picker.stop(true));
	});

	async function startSelecting() {
		try {
			await loadBulkPart('ThreadsBulk');
			picker.start(listId);
		} catch {
			toast.error($_('bulkmod.load_failed'));
		}
	}

	/** While selecting, a pointer click on a row (not on its controls) ticks it. */
	function onRowClick(e: MouseEvent) {
		if (!picker.active || e.detail === 0 || e.button !== 0) return;
		if (e.ctrlKey || e.metaKey || e.altKey) return; // open in a new tab or window, as always
		const target = e.target instanceof Element ? e.target : null;
		if (!target || target.closest('[data-bulk-pick]')) return; // its checkbox has its own
		if (target.closest('button, input, select, textarea, summary, [role="button"]')) return;
		const row = target.closest('[data-testid="thread-row"]');
		const i =
			row && table ? [...table.querySelectorAll('[data-testid="thread-row"]')].indexOf(row) : -1;
		if (i < 0 || urls[i] === undefined) return;
		e.preventDefault();
		e.stopPropagation();
		picker.click(urls[i], e.shiftKey, urls);
	}
	// The rows' "now" moves on each minute and on refocus (minuteClock): their bold, relative times
	// and day counts stay right in a tab left open; the pages themselves aren't fetched again.
	const clock = minuteClock();
	const ctx = $derived({ now: clock.now, joinedAt: member ? (joined ?? null) : null });

	// ── What the page shows. Without a join date (a failed read) the rows just aren't bold.
	const memberOnly = $derived(needsMember && !!session.user && !member);
	const joinedPending = $derived(!!joinedQ && joined === undefined && !joinedQ.error);
	const failure = $derived.by((): Error | null => {
		if (first?.error && !first.data) return first.error;
		// a later page failed while the list shows nothing: nothing to show but the error
		if (!items.length && last?.error && !last.data) return last.error;
		return null;
	});
	const loading = $derived(!first?.data || joinedPending || (!!readsQ && !reads && !readsQ.error));

	function retry() {
		if (joinedQ?.error) void joinedQ.refresh();
		if (first?.error) void first.refresh();
		if (last !== first && last?.error) void last.refresh();
	}

	const title = $derived(
		category ? pickText(category.name, i18n.locale) || category.key : $_(`shell.list_${key}`)
	);

	const newHref = $derived.by(() => {
		if (!session.isMember) return null;
		const access = session.access;
		if (category) {
			return access.canStart(category)
				? href(`/new?category=${encodeURIComponent(category.key)}`)
				: null;
		}
		return forum.visibleCategories().some((c) => access.canStart(c)) ? href('/new') : null;
	});

	const EMPTY = {
		latest: Rows3Icon,
		following: BellRingIcon,
		top: TrendingUpIcon
	} as const;

	const emptyText = $derived.by((): { title: string; hint?: string } => {
		if (category) {
			return {
				title: $_('listpages.empty_category'),
				hint: newHref ? $_('listpages.empty_category_hint') : undefined
			};
		}
		if (key === 'latest') {
			return {
				title: $_('listpages.empty_latest'),
				hint: newHref ? $_('listpages.empty_latest_hint') : undefined
			};
		}
		if (key === 'top') {
			return {
				title: $_('listpages.empty_top'),
				hint: $_('listpages.empty_top_hint', {
					values: { n: formatNumber(TOP_WINDOW_DAYS, i18n.locale) }
				})
			};
		}
		return { title: $_(`listpages.empty_${key}`), hint: $_(`listpages.empty_${key}_hint`) };
	});

	// ── The highlighted row, kept by thread URL so a refresh that reorders the list doesn't move
	// it to another thread.
	let focusUrl = $state<string | null>(null);
	const focus = $derived.by(() => {
		const i = focusUrl === null ? -1 : urls.indexOf(focusUrl);
		return i < 0 ? null : i;
	});
	let table = $state<HTMLElement | null>(null);

	const rowAt = (i: number) =>
		table?.querySelectorAll<HTMLElement>('[data-testid="thread-row"]')[i] ?? null;
	const titleLink = (row: HTMLElement, url: string) =>
		[...row.querySelectorAll<HTMLAnchorElement>('a[href]')].find(
			(a) => a.getAttribute('href') === href(url as `/${string}`)
		) ?? null;

	/** Highlights row `i`, scrolls it into view and puts the keyboard focus on its title. */
	function focusRow(i: number) {
		const url = urls[i];
		if (url === undefined) return;
		focusUrl = url;
		const row = rowAt(i);
		if (!row) return;
		row.scrollIntoView({ block: 'nearest' });
		titleLink(row, url)?.focus({ preventScroll: true });
	}

	/** The first row not scrolled past, where `j`/`k` start when no row is highlighted. */
	function firstInView(): number {
		const rows = table?.querySelectorAll<HTMLElement>('[data-testid="thread-row"]') ?? [];
		const i = [...rows].findIndex((r) => r.getBoundingClientRect().bottom > 0);
		return i < 0 ? Math.max(0, rows.length - 1) : i;
	}

	function move(step: 1 | -1) {
		if (loading || !urls.length) return;
		const i = focus === null ? firstInView() : focus + step;
		focusRow(Math.min(urls.length - 1, Math.max(0, i)));
	}

	/** Remembers the list as it is now, with row `row` highlighted. */
	function remember(row: number | null) {
		rememberList(listUrl, urls, row, beside ? 0 : window.scrollY);
		if (listId) savedCursors.set(listId, [...cursors]);
	}

	function open() {
		if (focus === null) return;
		remember(focus);
		void goto(href(urls[focus] as `/${string}`));
	}

	onMount(() =>
		beside
			? undefined
			: useShortcuts({
					next: () => move(1),
					prev: () => move(-1),
					open
				})
	);

	// Tabbing onto a row's links highlights that row too, so `j`/`k` go on from there.
	$effect(() => {
		const el = table;
		if (!el) return;
		const onfocusin = (e: FocusEvent) => {
			const row =
				e.target instanceof Element ? e.target.closest('[data-testid="thread-row"]') : null;
			if (!row) return;
			const i = [...el.querySelectorAll('[data-testid="thread-row"]')].indexOf(row);
			if (i >= 0 && urls[i] !== undefined) focusUrl = urls[i];
		};
		el.addEventListener('focusin', onfocusin);
		return () => el.removeEventListener('focusin', onfocusin);
	});

	// Opening a thread by any means (a click, Enter on its title, `o`) remembers the list with
	// that thread's row highlighted.
	beforeNavigate(({ to }) => {
		if (to?.route.id !== THREAD_ROUTE) {
			// beside a thread, leaving for the list's own page (Esc, Back) keeps its loaded pages
			// and the thread's row for that page to restore
			if (beside) {
				const i = urls.indexOf(page.url.pathname);
				remember(i >= 0 ? i : null);
			}
			return;
		}
		const i = urls.indexOf(to.url.pathname);
		if (i >= 0) focusUrl = urls[i];
		remember(i >= 0 ? i : focus);
	});

	// ── Back from a thread opened here: the same pages, scroll position and highlighted row (the
	// thread last shown, when the thread page stepped to another one of this list).
	let restoring = $state<{ focus: number | null; scrollY: number; thread: string } | null>(null);

	afterNavigate(({ from }) => {
		if (beside || from?.route.id !== THREAD_ROUTE) return;
		const thread = from.url.pathname;
		if (neighbors(thread).listUrl !== listUrl) return;
		const rec = recallList(listUrl);
		if (!rec) return;
		const saved = listId ? savedCursors.get(listId) : undefined;
		if (listId && saved?.length) more = { id: listId, cursors: saved };
		restoring = { ...rec, thread };
	});

	$effect(() => {
		const r = restoring;
		if (!r || loading || failure) return;
		if (pages.some((p) => !p.data && !p.error)) return; // every remembered page in place first
		untrack(() => {
			restoring = null;
			window.scrollTo(0, r.scrollY);
			const i = urls.indexOf(r.thread);
			const at = i >= 0 ? i : r.focus;
			if (at !== null && at < urls.length) focusRow(at);
		});
	});
</script>

<div class="flex flex-col gap-4">
	{#if parts}
		<parts.ListHeading {title} {category} {newHref}>
			{@render children?.()}
			{#if canBulk && !loading && items.length > 0}{@render bulkStart()}{/if}
		</parts.ListHeading>
	{:else}
		{@render children?.()}
	{/if}

	{#if memberOnly}
		<EmptyState
			title={$_('listpages.members_only')}
			description={$_('listpages.members_only_hint')}
			icon={LockIcon}
		/>
	{:else if failure && needsMember && needsForumUpdate(failure)}
		<!-- dmart refused the member's own reads or follows: the forum predates them (review C1) -->
		<EmptyState
			title={$_('upgrade.needed')}
			description={$_('upgrade.needed_hint')}
			icon={WrenchIcon}
		/>
	{:else if failure}
		<EmptyState title={$_('listpages.load_failed')} description={failure.message}>
			<Button variant="outline" onclick={retry}>{$_('common.retry')}</Button>
		</EmptyState>
	{:else}
		<!-- while selecting, a click on a row ticks it (onRowClick); keyboard users have its checkbox -->
		<div
			bind:this={table}
			class={[
				'[&_[data-testid=thread-row]]:scroll-mt-4 [&_[data-testid=thread-row]]:scroll-mb-20 md:[&_[data-testid=thread-row]]:scroll-mb-4',
				// a shift-click ticks a range of rows, not the text between them
				picker.active && 'select-none'
			]}
			onclickcapture={onRowClick}
		>
			{#if parts}
				<parts.ThreadTable
					items={tableItems}
					{focus}
					showCategory={!category}
					{loading}
					{ctx}
					{empty}
					pick={canBulk && picker.active ? pick : undefined}
				/>
			{:else}
				<ThreadTable items={[]} loading {ctx} />
			{/if}
		</div>
		{#if showMore && !loading}
			<LoadMore onclick={loadMore} loading={!!last?.loading} remaining={last?.data?.remaining} />
		{/if}
		{#if canBulk && category && picker.active && bulkParts.ThreadsBulk}
			<bulkParts.ThreadsBulk {picker} {category} rows={bulkRows} />
		{/if}
	{/if}
</div>

{#snippet bulkStart()}
	<div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-1" data-testid="bulk-start">
		{#if picker.active}
			<p class="text-sm text-muted-foreground">{$_('bulkmod.hint_threads')}</p>
			<Button
				variant="outline"
				size="sm"
				class="h-11 md:h-8"
				disabled={picker.busy}
				onclick={() => picker.stop()}
			>
				{$_('common.cancel')}
			</Button>
		{:else}
			<Button
				variant="outline"
				size="sm"
				class="h-11 md:h-8"
				onclick={startSelecting}
				data-testid="bulk-select"
			>
				<ListChecksIcon />{$_('bulkmod.select')}
			</Button>
		{/if}
	</div>
{/snippet}

{#snippet pick(item: TableItem, i: number)}
	<BulkCheck
		{picker}
		key={urls[i]}
		item={item.thread}
		label={$_('bulkmod.pick_thread', { values: { title: item.thread.body.title } })}
		order={() => urls}
	/>
{/snippet}

{#snippet empty()}
	<EmptyState
		title={emptyText.title}
		description={emptyText.hint}
		icon={category ? undefined : EMPTY[key ?? 'latest']}
		children={quietTopHome ? seeLatest : undefined}
	></EmptyState>
{/snippet}

{#snippet seeLatest()}
	<Button href={href(listPath('latest', settings))} variant="outline">
		{$_('listpages.see_latest')}
	</Button>
{/snippet}
