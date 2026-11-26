<!--
  The picture viewer (round 2 §2): one picture of a post's body over the whole screen, dark in
  either color scheme. The top row holds "2 / 5" when the post has several pictures (with "Picture
  2 of 5" for screen readers, announced as it changes), "Open original" (the picture's own
  address, in a new tab) and Close; the picture sits in the middle, fit inside the screen and
  never enlarged past its own size, with Previous and Next at the line's start and end when there
  are several; its alt text is the caption under it. The arrow keys step (→ is next in English,
  ← in Arabic), as does a sideways swipe, round the ends; Escape, Close or a click on the dark
  space around the picture closes it. The dialog primitives trap the focus; it starts on the
  viewer itself (so a Space that opened it cannot press a button here) and goes back through
  `onrestore` when it closes.
  Props: pictures (Picture[], at least one), index ($bindable: the one shown), open ($bindable),
  onrestore (gives the focus back to the post).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import XIcon from '@lucide/svelte/icons/x';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { keyStep, stepIndex, swipeStep, type Picture } from './pictures';

	interface Props {
		pictures: Picture[];
		index?: number;
		open?: boolean;
		onrestore: () => void;
	}

	let { pictures, index = $bindable(0), open = $bindable(false), onrestore }: Props = $props();

	const shown = $derived(pictures[index] ?? pictures[0]);
	const several = $derived(pictures.length > 1);
	const n = $derived(formatNumber(index + 1, i18n.locale));
	const total = $derived(formatNumber(pictures.length, i18n.locale));

	let viewer = $state<HTMLElement | null>(null);

	function go(step: number) {
		if (several && step) index = stepIndex(index, step, pictures.length);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		const step = keyStep(e.key, i18n.dir);
		if (!step || !several) return;
		e.preventDefault();
		go(step);
	}

	/**
	 * The stage around the picture: a sideways swipe steps (not while the page is pinch-zoomed,
	 * where the finger pans), a click on the dark space closes.
	 */
	function stage(node: HTMLElement) {
		let start: { x: number; y: number } | null = null;
		const down = (e: TouchEvent) => {
			const t = e.touches[0];
			start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
		};
		const up = (e: TouchEvent) => {
			const from = start;
			start = null;
			const t = e.changedTouches[0];
			if (!from || !t || e.touches.length > 0) return;
			if ((window.visualViewport?.scale ?? 1) > 1.01) return;
			go(swipeStep(t.clientX - from.x, t.clientY - from.y, i18n.dir));
		};
		const click = (e: MouseEvent) => {
			if (e.target === node) open = false;
		};
		node.addEventListener('touchstart', down, { passive: true });
		node.addEventListener('touchend', up, { passive: true });
		node.addEventListener('click', click);
		return () => {
			node.removeEventListener('touchstart', down);
			node.removeEventListener('touchend', up);
			node.removeEventListener('click', click);
		};
	}

	const control =
		'inline-flex min-h-11 items-center justify-center rounded-full text-white transition-[background-color] hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		bind:ref={viewer}
		showCloseButton={false}
		tabindex={-1}
		data-testid="picture-viewer"
		class="inset-0 flex max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-black/95 p-0 text-white ring-0 sm:max-w-none"
		{onkeydown}
		onOpenAutoFocus={(e) => {
			e.preventDefault();
			viewer?.focus({ preventScroll: true });
		}}
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			onrestore();
		}}
	>
		<Dialog.Title class="sr-only">{$_('pictures.viewer')}</Dialog.Title>
		<p class="sr-only" aria-live="polite">
			{#if several}{$_('pictures.position', { values: { n, total } })}{/if}
		</p>

		<div class="flex items-center gap-1 p-2 sm:p-3">
			{#if several}
				<!-- "2 / 5" reads the same way in either direction -->
				<p
					class="px-3 text-sm tabular-nums"
					dir="ltr"
					aria-hidden="true"
					data-testid="picture-count"
				>
					{n} / {total}
				</p>
			{/if}
			<a
				href={shown.src}
				target="_blank"
				rel="noopener noreferrer"
				class="{control} ms-auto gap-1.5 px-3 text-sm"
			>
				<ExternalLinkIcon class="size-4 shrink-0" aria-hidden="true" />
				{$_('pictures.original')}
			</a>
			<Dialog.Close>
				{#snippet child({ props })}
					<button
						{...props}
						type="button"
						class="{control} size-11 shrink-0"
						aria-label={$_('common.close')}
					>
						<XIcon class="size-5" aria-hidden="true" />
					</button>
				{/snippet}
			</Dialog.Close>
		</div>

		<div
			class="relative flex min-h-0 flex-1 items-center justify-center px-3 sm:px-16"
			{@attach stage}
		>
			{#key shown.src}
				<img
					src={shown.src}
					srcset={shown.srcset ?? undefined}
					alt={shown.alt}
					draggable="false"
					class="max-h-full max-w-full object-contain select-none"
				/>
			{/key}
			{#if several}
				<button
					type="button"
					class="{control} absolute start-2 top-1/2 size-11 -translate-y-1/2 bg-black/50 ring-1 ring-white/25 sm:start-3"
					aria-label={$_('pictures.previous')}
					onclick={() => go(-1)}
				>
					<ChevronLeftIcon class="size-6 rtl:-scale-x-100" aria-hidden="true" />
				</button>
				<button
					type="button"
					class="{control} absolute end-2 top-1/2 size-11 -translate-y-1/2 bg-black/50 ring-1 ring-white/25 sm:end-3"
					aria-label={$_('pictures.next')}
					onclick={() => go(1)}
				>
					<ChevronRightIcon class="size-6 rtl:-scale-x-100" aria-hidden="true" />
				</button>
			{/if}
		</div>

		<!-- the picture's own alt says it to screen readers; this is the same text, for the eye -->
		<p
			class="mx-auto max-h-[20dvh] min-h-6 w-full max-w-3xl overflow-y-auto px-4 pt-2 pb-4 text-center text-sm break-words"
			dir="auto"
			aria-hidden="true"
			data-testid="picture-caption"
		>
			{shown.alt}
		</p>
	</Dialog.Content>
</Dialog.Root>
