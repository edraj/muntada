<!--
  The announcement bar (model/announcement.ts): the admin's one line of inline markdown, above
  every page of every layout (the root layout draws it above the layout's own header or rail), in
  its tone, for its audience, until its end. Dismissible: this browser remembers the dismissed
  text (by its hash), so an edited text shows again. While it shows, `--announce-top` on the
  page root holds how much of it is still on screen, so a rail pinned to the top of the window
  (Default's, the back office's) starts under it and moves up as it scrolls away.
  Props: preview? (the admin's preview: an announcement drawn as is, whoever reads it, with no
  dismissal and no page offset). `--announce-h` holds its height: the page under it fills the rest
  of the window (app.css), so a short page does not scroll.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import XIcon from '@lucide/svelte/icons/x';
	import { dismissedHere, dismissHere } from '$lib/forum/announcement';
	import {
		announcementPlain,
		announcementShown,
		type Announcement,
		type AnnouncementTone
	} from '$lib/model/announcement';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	let { preview }: { preview?: Announcement } = $props();

	/** The time, ticking over when the announcement ends (so it hides on time). */
	let now = $state(Date.now());
	let dismissed = $state<string | null>(null);

	const stored = $derived(forum.settings?.announcement ?? null);
	const a = $derived(preview ?? stored);
	const shown = $derived.by(() => {
		if (preview) return !!preview.text.trim();
		if (
			!announcementShown(stored, {
				signedIn: !!session.user,
				member: session.isMember,
				now
			})
		)
			return false;
		return dismissed !== stored.text && !dismissedHere(stored.text);
	});

	// the end, while the page stays open: one timer to it (a day at most; then it checks again)
	$effect(() => {
		const end = a?.ends_at;
		if (preview || !end || !shown) return;
		const t = setTimeout(
			() => (now = Date.now()),
			Math.min(Math.max(0, end - now) + 50, 86_400_000)
		);
		return () => clearTimeout(t);
	});

	// The text as safe HTML; the renderer loads with the first announcement shown. Until it has
	// rendered this very text, the bar shows the text without its marks (announcementPlain), so it
	// never draws empty and then grows.
	const text = $derived(shown ? (a?.text ?? '') : '');
	const plain = $derived(announcementPlain(text));
	let rendered = $state<{ text: string; html: string } | null>(null);
	const html = $derived(rendered && rendered.text === text ? rendered.html : null);
	$effect(() => {
		const t = text;
		if (!t) return;
		let live = true;
		void import('$lib/markdown').then((m) => {
			if (live) rendered = { text: t, html: m.renderAnnouncement(t) };
		});
		return () => {
			live = false;
		};
	});

	function dismiss(): void {
		if (!stored) return;
		dismissHere(stored.text);
		dismissed = stored.text;
	}

	// ── `--announce-top`: the bar's height still on screen, for rails pinned to the window top.
	let bar = $state<HTMLElement | null>(null);
	$effect(() => {
		const el = bar;
		if (preview || !el) return;
		const root = document.documentElement;
		let frame = 0;
		const measure = () => {
			frame = 0;
			const bottom = Math.max(0, Math.round(el.getBoundingClientRect().bottom));
			if (bottom > 0) root.style.setProperty('--announce-top', `${bottom}px`);
			else root.style.removeProperty('--announce-top');
			root.style.setProperty('--announce-h', `${el.offsetHeight}px`);
		};
		const soon = () => {
			if (!frame) frame = requestAnimationFrame(measure);
		};
		const sized = new ResizeObserver(soon);
		sized.observe(el);
		addEventListener('scroll', soon, { passive: true });
		addEventListener('resize', soon, { passive: true });
		measure();
		return () => {
			removeEventListener('scroll', soon);
			removeEventListener('resize', soon);
			sized.disconnect();
			if (frame) cancelAnimationFrame(frame);
			root.style.removeProperty('--announce-top');
			root.style.removeProperty('--announce-h');
		};
	});

	const ICONS: Record<AnnouncementTone, typeof InfoIcon> = {
		info: InfoIcon,
		warning: TriangleAlertIcon,
		success: CircleCheckIcon
	};
	const TONES: Record<AnnouncementTone, string> = {
		info: 'border-primary/25 bg-[color-mix(in_oklab,var(--primary)_12%,var(--background))] text-foreground',
		warning: 'border-highlight bg-highlight text-highlight-foreground',
		success:
			'border-success/30 bg-[color-mix(in_oklab,var(--success)_14%,var(--background))] text-foreground'
	};
</script>

{#if shown && a}
	{@const Icon = ICONS[a.tone]}
	<div
		bind:this={bar}
		role="region"
		aria-label={$_('announcement.region')}
		class={cn('relative z-50 border-b', TONES[a.tone])}
		data-testid={preview ? 'announcement-preview' : 'announcement-bar'}
		data-announcement-bar={preview ? undefined : ''}
		data-tone={a.tone}
	>
		<div class="mx-auto flex max-w-[1680px] items-start gap-2.5 px-4 py-2 text-sm leading-snug">
			<Icon
				class={cn('mt-0.5 size-4 shrink-0', a.tone === 'success' && 'text-success')}
				aria-hidden="true"
			/>
			<p class="announcement min-w-0 flex-1 break-words" dir="auto">
				{#if html !== null}
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderAnnouncement sanitizes (DOMPurify: a, strong, em) -->
					{@html html}
				{:else}
					{plain}
				{/if}
			</p>
			{#if !preview}
				<button
					type="button"
					class="-my-1 -me-1.5 grid size-7 shrink-0 place-items-center rounded-md opacity-80 outline-none hover:bg-foreground/10 hover:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50"
					aria-label={$_('announcement.dismiss')}
					onclick={dismiss}
				>
					<XIcon class="size-4" aria-hidden="true" />
				</button>
			{/if}
		</div>
	</div>
{/if}

<style>
	.announcement :global(a) {
		font-weight: 500;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
