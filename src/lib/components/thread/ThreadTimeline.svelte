<!--
  The thread timeline, beside the document column on a wide screen: the opening post's short date
  at the top, the last post's age at the bottom, and between them a track in the theme's primary
  colour with a marker at the post being read, "N / total" and that post's short date beside it.
  Posts are the opening post, then the main replies (timeline.ts); side replies are not on it.
  - Following the reading: on scroll and resize (once per frame) and when the posts change, the
    marker moves to the last post on the page whose top has reached a line near the top of the
    window (CURRENT_LINE_PX, `currentPost`), or to the last post on the page once the page is
    scrolled to its end. Only the posts mounted on the page are measured (`readingPost`), and
    nothing while the timeline is hidden (a container narrower than 74rem): it measures again
    when its track gets a box (a ResizeObserver).
  - Jumping: press on the marker or anywhere on the track and drag; the marker follows the pointer
    (a preview, nothing loads) and the release jumps there (`onjump`), so a click on the track
    jumps to the clicked spot. A press on the marker holds it where it was grabbed (it doesn't
    move), and a release on the post being read jumps nowhere. Escape while dragging cancels the
    drag; it never reaches the page's Escape (back to the list). A cancelled pointer, or a drag
    that lost its pointer capture, jumps nowhere.
  - After a jump the marker stays on its target (held) while the page gets there: until the first
    scroll event once the target post is on the page, or JUMP_HOLD_MS, whichever comes first (the
    page's own scrolls while the target's reply page loads don't end it). A new drag or key press
    replaces it.
  - Keyboard: the marker is the slider (value 1 to the total, value text "Post N of total,
    <date>"). The arrows (in the reading direction), Page Up / Page Down, Home and End move the
    preview (`keyStep`); it jumps once the keys rest for KEY_PAUSE_MS. Escape before then calls
    the jump off (and doesn't go back to the list). A key jump leaves the focus on the slider, so
    the keys go on moving it; a pointer jump focuses the post.
  Props: posts (TimelinePost[]: at least two to be useful), onjump (name, by) => void (follow that
  post's link; `by` is 'keys' or 'pointer'), class?.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { formatNumber, formatRelative, formatShortDate } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { cn } from '$lib/utils';
	import {
		JUMP_HOLD_MS,
		KEY_PAUSE_MS,
		fractionOf,
		keyStep,
		postAt,
		postIndex,
		readingPost,
		type JumpBy,
		type TimelinePost
	} from './timeline';

	interface Props {
		posts: readonly TimelinePost[];
		onjump: (name: string, by: JumpBy) => void;
		class?: string;
	}

	let { posts, onjump, class: className }: Props = $props();

	/** The post being read (0-based), from the scroll. */
	let current = $state(0);
	/** Where a drag or the keys point (0-based) until they jump; null: nowhere. */
	let preview = $state<number | null>(null);
	/** A jump's target (0-based), shown while the page gets there; null: none. */
	let held = $state<number | null>(null);
	let holdTimer: ReturnType<typeof setTimeout> | undefined;
	/** A scroll event came since the last measure (it can end a hold). */
	let scrolled = false;
	/** The pointer dragging the marker; null: no drag. */
	let dragging: number | null = null;
	/** How far below the marker's centre the drag holds it (0 when it began on the bare track). */
	let grab = 0;
	/** The post being read when the drag began (null: the marker showed a preview or a hold). */
	let pressed: number | null = null;
	let keyTimer: ReturnType<typeof setTimeout> | undefined;
	let frame = 0;

	let track = $state<HTMLElement | null>(null);
	let marker = $state<HTMLElement | null>(null);

	const total = $derived(posts.length);
	const last = $derived(Math.max(0, total - 1));
	/** Each post's place on the timeline, by name (measure() reads the posts on the page by it). */
	const index = $derived(postIndex(posts));
	/** The post the marker shows (0-based): the preview, else a jump's target, else the current post. */
	const shown = $derived(Math.min(preview ?? held ?? current, last));
	const fraction = $derived(fractionOf(shown, total));

	const num = (n: number) => formatNumber(n, i18n.locale);
	const shownDate = $derived(posts[shown] ? formatShortDate(posts[shown].at, i18n.locale) : '');
	const position = $derived(
		$_('thread.timeline_position', { values: { n: num(shown + 1), total: num(total) } })
	);
	const valueText = $derived(
		$_('thread.timeline_post', {
			values: { n: num(shown + 1), total: num(total), date: shownDate }
		})
	);
	const startDate = $derived(posts[0] ? formatShortDate(posts[0].at, i18n.locale) : '');
	const lastAge = $derived(posts[last] ? formatRelative(posts[last].at, i18n.locale) : '');

	// The preview and a held target never point past the posts (an index refresh can drop a reply
	// meanwhile).
	$effect(() => {
		const end = last;
		untrack(() => {
			if (preview !== null && preview > end) preview = end;
			if (held !== null && held > end) held = end;
		});
	});

	// ── Following the reading
	const atPageEnd = () =>
		window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;

	function measure() {
		frame = 0;
		// hidden (a container narrower than 74rem): nothing to follow; it measures again once shown
		const at = readingPost(track, document, index, total, atPageEnd);
		if (at === null) return;
		current = at;
		// a scroll ends a hold once the target is on the page: before that it is the page making
		// room for it (a reply page loading, a fold opening), not the landing
		if (scrolled) {
			scrolled = false;
			if (held !== null && document.getElementById(posts[held]?.name ?? '')) release();
		}
	}

	function schedule() {
		if (!frame) frame = requestAnimationFrame(measure);
	}

	function onscroll() {
		scrolled = true;
		schedule();
	}

	// the posts changed (an index refresh): measure them again
	$effect(() => {
		void posts;
		schedule();
	});

	// The track gets a box when the timeline shows (or loses it when it hides): its container can
	// widen without the window resizing. Measure then, so the marker isn't stale.
	$effect(() => {
		const el = track;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const seen = new ResizeObserver(schedule);
		seen.observe(el);
		return () => seen.disconnect();
	});

	onMount(() => {
		window.addEventListener('scroll', onscroll, { passive: true });
		window.addEventListener('resize', schedule, { passive: true });
		return () => {
			window.removeEventListener('scroll', onscroll);
			window.removeEventListener('resize', schedule);
			if (frame) cancelAnimationFrame(frame);
			stopKeys();
			endDrag();
			release();
		};
	});

	/** Jumps to the previewed post, held on the marker until the page scrolls (or JUMP_HOLD_MS). */
	function jump(by: JumpBy) {
		const target = preview;
		preview = null;
		const name = target === null ? undefined : posts[target]?.name;
		if (target === null || name === undefined) return;
		release();
		held = target;
		scrolled = false;
		holdTimer = setTimeout(release, JUMP_HOLD_MS);
		onjump(name, by);
	}

	/** The marker follows the scroll again. */
	function release() {
		clearTimeout(holdTimer);
		holdTimer = undefined;
		held = null;
	}

	// ── Pointer: press, drag, release
	/** The track fraction for a pointer at `y`: the marker's centre `grab` px above it. */
	function fractionAt(y: number): number {
		if (!track || !marker) return 0;
		const box = track.getBoundingClientRect();
		const free = box.height - marker.offsetHeight;
		return free > 0 ? (y - grab - box.top - marker.offsetHeight / 2) / free : 0;
	}

	function onpointerdown(e: PointerEvent) {
		if (!track || !marker || !e.isPrimary || e.button !== 0 || dragging !== null) return;
		// no text selection or mouse events; the slider takes the focus, as a native one does
		e.preventDefault();
		// pressed on the marker (at its height): it is held where it was grabbed, so it doesn't move
		const m = marker.getBoundingClientRect();
		grab = e.clientY >= m.top && e.clientY <= m.bottom ? e.clientY - (m.top + m.height / 2) : 0;
		pressed = preview === null && held === null ? shown : null;
		stopKeys();
		release();
		track.setPointerCapture(e.pointerId);
		dragging = e.pointerId;
		window.addEventListener('keydown', onescape, true);
		marker?.focus({ preventScroll: true });
		preview = postAt(fractionAt(e.clientY), total);
	}

	function onpointermove(e: PointerEvent) {
		if (e.pointerId === dragging) preview = postAt(fractionAt(e.clientY), total);
	}

	function onpointerup(e: PointerEvent) {
		if (e.pointerId !== dragging) return;
		endDrag();
		// let go on the post being read: nothing to jump to (no hash, no scroll, no focus move)
		if (preview === pressed) preview = null;
		else jump('pointer');
	}

	/**
	 * A cancelled pointer, or a drag that lost its capture without a pointerup (the window lost the
	 * focus, say): the drag ends and jumps nowhere. After a pointerup or Escape the drag is over
	 * already, so their own loss of the capture does nothing.
	 */
	function onpointercancel(e: PointerEvent) {
		if (e.pointerId !== dragging) return;
		endDrag();
		preview = null;
	}

	/**
	 * Escape while dragging (a capture listener on the window, there only during a drag): the
	 * marker goes back, and the page's shortcuts (bubbling, on the window) never see the key.
	 */
	function onescape(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		if (dragging !== null && track?.hasPointerCapture(dragging)) {
			track.releasePointerCapture(dragging);
		}
		endDrag();
		preview = null;
	}

	function endDrag() {
		dragging = null;
		window.removeEventListener('keydown', onescape, true);
	}

	// ── Keyboard: the slider's keys move the preview; it jumps once they rest
	function stopKeys() {
		clearTimeout(keyTimer);
		keyTimer = undefined;
	}

	function onkeydown(e: KeyboardEvent) {
		if (dragging !== null || e.altKey || e.ctrlKey || e.metaKey) return;
		// Escape while a key jump waits calls it off (the page's shortcuts skip a prevented key, so
		// it doesn't go back to the list); with nothing waiting, Escape is the page's again
		if (e.key === 'Escape' && keyTimer !== undefined) {
			e.preventDefault();
			stopKeys();
			preview = null;
			return;
		}
		const next = keyStep(e.key, i18n.dir, shown, total);
		if (next === null) return;
		e.preventDefault();
		release();
		preview = next;
		stopKeys();
		keyTimer = setTimeout(() => {
			keyTimer = undefined;
			jump('keys');
		}, KEY_PAUSE_MS);
	}
</script>

<aside
	aria-label={$_('thread.timeline')}
	data-testid="thread-timeline"
	class={cn('h-104 max-h-[calc(100dvh-3rem)] text-xs select-none', className)}
>
	<div class="flex h-full flex-col gap-2">
		<p class="text-muted-foreground">{startDate}</p>
		<!-- the pointer's way to the slider inside it (the keyboard's is the slider); not a control -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			bind:this={track}
			data-testid="timeline-track"
			class="relative min-h-0 flex-1 cursor-pointer touch-none"
			{onpointerdown}
			{onpointermove}
			{onpointerup}
			{onpointercancel}
			onlostpointercapture={onpointercancel}
		>
			<span class="absolute inset-y-0 start-0.5 w-0.5 rounded-full bg-primary/30" aria-hidden="true"
			></span>
			<div
				bind:this={marker}
				role="slider"
				tabindex="0"
				aria-label={$_('thread.timeline')}
				aria-orientation="vertical"
				aria-valuemin={1}
				aria-valuemax={total}
				aria-valuenow={shown + 1}
				aria-valuetext={valueText}
				class="absolute start-0 flex h-12 max-w-full items-center gap-2 rounded-sm pe-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
				style:top="{fraction * 100}%"
				style:translate="0 {-fraction * 100}%"
				{onkeydown}
			>
				<span class="h-full w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
				<span class="flex min-w-0 flex-col leading-tight" aria-hidden="true">
					<span class="text-sm font-semibold text-foreground tabular-nums">{position}</span>
					<span class="truncate text-muted-foreground">{shownDate}</span>
				</span>
			</div>
		</div>
		<p class="text-muted-foreground">{lastAge}</p>
	</div>
</aside>
