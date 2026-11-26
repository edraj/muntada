<!--
  The profile card of an @mention (spec §6.4). Put one beside a rendered body (`{@html}` from
  renderMarkdown, whose mentions are `a[data-mention]`): it listens on `root` for those links. A
  post's author link and picture carry `data-mention` too (UserLink `card`), so they open it.
  Resting the pointer or the keyboard focus on a mention for a second opens a card near it
  (avatar, display name, @shortname, bio, member since); it closes when the pointer leaves (after
  a short grace, so the pointer can move onto the card), on Escape, on blur and on scroll. The
  person's member tags show under the name, all of them and without Author (MemberTags). The
  card is tooltip content (`role="tooltip"`, the link's `aria-describedby`): nothing in it takes
  focus, and a click on the link still opens the profile. Touch never opens it.
  One card can serve a whole page: the thread page puts one on its document column.
  Props: root (the element holding the rendered body), skip? (a selector: mentions inside a match
  are left to another card, e.g. `.cm-editor`, as an Editor shows its own).
-->
<script lang="ts">
	import { Portal } from 'bits-ui';
	import { _ } from 'svelte-i18n';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { profileCard } from '$lib/forum/userPosts';
	import { i18n } from '$lib/i18n';
	import { excerpt } from '$lib/markdown';
	import { profilePath } from '$lib/model/paths';
	import { cached } from '$lib/state/cache.svelte';
	import {
		hoverIntent,
		MENTION_GRACE,
		MENTION_OPEN_DELAY,
		mentionAt,
		placeCard
	} from './mentionCard';

	interface Props {
		root: HTMLElement | null | undefined;
		skip?: string;
	}

	let { root, skip }: Props = $props();

	const uid = $props.id();
	const id = `mention-card-${uid}`;
	let anchor = $state<HTMLAnchorElement | null>(null);
	let card = $state<HTMLElement | null>(null);
	let pos = $state<{ top: number; left: number } | null>(null);

	const user = $derived(anchor?.dataset.mention ?? null);
	const cardQ = $derived.by(() => {
		const u = user;
		return u ? cached(`profilecard:${u}`, [profilePath(u)], () => profileCard(u)) : null;
	});
	const data = $derived(cardQ?.data);
	const name = $derived(data?.profile.displayname || user || '');
	const bio = $derived(data?.profile.bio ? excerpt(data.profile.bio, 160) : '');
	const since = $derived(
		data?.since
			? new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
					dateStyle: 'long'
				}).format(data.since)
			: ''
	);

	// The link's own description (an author link's member tags) is kept while the card adds its id.
	let ownDescription: string | null = null;
	const intent = hoverIntent<HTMLAnchorElement>({
		openDelay: MENTION_OPEN_DELAY,
		grace: MENTION_GRACE,
		onOpen: (a) => {
			if (!a.isConnected) return;
			pos = null;
			ownDescription = a.getAttribute('aria-describedby');
			a.setAttribute('aria-describedby', ownDescription ? `${ownDescription} ${id}` : id);
			anchor = a;
		},
		onClose: () => {
			if (ownDescription) anchor?.setAttribute('aria-describedby', ownDescription);
			else anchor?.removeAttribute('aria-describedby');
			ownDescription = null;
			anchor = null;
		}
	});

	// Delegated: the links live inside `{@html}`, so nothing can wrap them.
	$effect(() => {
		const el = root;
		if (!el) return;
		const ignore = skip;
		const at = (t: EventTarget | null) => mentionAt(t, el, ignore);
		const over = (e: PointerEvent) => {
			const a = at(e.target);
			if (a && e.pointerType !== 'touch') intent.enter(a);
		};
		const out = (e: PointerEvent) => {
			const a = at(e.target);
			if (a && !(e.relatedTarget instanceof Node && a.contains(e.relatedTarget))) intent.leave();
		};
		const focusin = (e: FocusEvent) => {
			const a = at(e.target);
			if (a) intent.enter(a);
		};
		const focusout = (e: FocusEvent) => {
			if (at(e.target)) intent.close();
		};
		el.addEventListener('pointerover', over);
		el.addEventListener('pointerout', out);
		el.addEventListener('focusin', focusin);
		el.addEventListener('focusout', focusout);
		return () => {
			el.removeEventListener('pointerover', over);
			el.removeEventListener('pointerout', out);
			el.removeEventListener('focusin', focusin);
			el.removeEventListener('focusout', focusout);
			intent.close();
		};
	});

	// While open: Escape closes it (before the page's own Escape shortcut), and so does scrolling.
	$effect(() => {
		if (!anchor) return;
		const key = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			intent.close();
		};
		const close = () => intent.close();
		window.addEventListener('keydown', key, true);
		window.addEventListener('scroll', close, { capture: true, passive: true });
		window.addEventListener('resize', close);
		return () => {
			window.removeEventListener('keydown', key, true);
			window.removeEventListener('scroll', close, true);
			window.removeEventListener('resize', close);
		};
	});

	// Placed once it has a size, and again when its content changes size (skeleton → profile).
	$effect(() => {
		const a = anchor;
		const c = card;
		if (!a || !c) return;
		const place = () => {
			const rect = a.getClientRects()[0] ?? a.getBoundingClientRect();
			pos = placeCard(
				rect,
				{ width: c.offsetWidth, height: c.offsetHeight },
				{ width: document.documentElement.clientWidth, height: window.innerHeight },
				// the paragraph's direction (the link itself is isolated, dir="auto")
				getComputedStyle(a.parentElement ?? a).direction === 'rtl'
			);
		};
		place();
		const ro = new ResizeObserver(place);
		ro.observe(c);
		return () => ro.disconnect();
	});
</script>

{#if anchor && user}
	<Portal>
		<div
			bind:this={card}
			{id}
			role="tooltip"
			data-testid="mention-card"
			class="fixed z-50 flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2.5 rounded-[10px] border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg"
			style:top="{pos?.top ?? 0}px"
			style:left="{pos?.left ?? 0}px"
			style:visibility={pos ? 'visible' : 'hidden'}
			onpointerenter={() => intent.hold()}
			onpointerleave={() => intent.leave()}
		>
			{#if cardQ?.loading && !data}
				<div class="flex items-center gap-3" aria-busy="true" aria-label={$_('mentions.loading')}>
					<Skeleton class="size-11 shrink-0 rounded-full" />
					<div class="flex flex-1 flex-col gap-2">
						<Skeleton class="h-4 w-2/3" />
						<Skeleton class="h-3 w-1/3" />
					</div>
				</div>
			{:else if data}
				<div class="flex min-w-0 items-center gap-3">
					<Avatar {user} profile={data.profile} class="size-11 shrink-0" />
					<div class="min-w-0">
						<p class="truncate font-semibold"><bdi>{name}</bdi></p>
						<p class="truncate text-muted-foreground"><bdi dir="ltr">@{user}</bdi></p>
					</div>
				</div>
				<!-- every tag: nothing in a tooltip card takes focus, so no "+N" button here -->
				<MemberTags {user} max={Infinity} />
				{#if bio}
					<p class="line-clamp-3 leading-relaxed break-words" dir="auto">{bio}</p>
				{/if}
				{#if since}
					<p class="text-xs text-muted-foreground">
						{$_('mentions.member_since', { values: { date: since } })}
					</p>
				{/if}
			{:else}
				<p class="text-muted-foreground">
					{$_(cardQ?.error ? 'mentions.failed' : 'mentions.not_found')}
				</p>
			{/if}
		</div>
	</Portal>
{/if}
