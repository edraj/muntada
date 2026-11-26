<!--
  Link previews while writing (round 3, feature 14; forum/previews.ts): under the composer's text,
  a card for each link alone on its line (3 at most), asked of the server a moment after typing
  pauses, one link at a time. ✕ drops a card (that link isn't previewed again in this box). The
  cards the member keeps are `previews` (bindable), which the post is created with. Shown only
  while previews work for this forum (signed in, Update forum ran, the admin's switch on,
  montada_api running); otherwise nothing at all.
  Props: body (the text being written), previews ($bindable), disabled.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { _ } from 'svelte-i18n';
	import XIcon from '@lucide/svelte/icons/x';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import { Button } from '$lib/components/ui/button';
	import {
		cachedPreviewRoute,
		cachedPreviewsState,
		fetchPreview,
		knownPreview,
		type PreviewDraft
	} from '$lib/forum/previews';
	import { previewHost, previewLinks } from '$lib/model/previews';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		body: string;
		previews?: PreviewDraft[];
		disabled?: boolean;
	}

	let { body, previews = $bindable([]), disabled = false }: Props = $props();

	/** How long typing must pause before the links are asked about. */
	const SETTLE_MS = 700;
	/** How long to wait after the server says "too many". */
	const BUSY_MS = 60_000;
	/** How long to wait while another preview of the member's is being made. */
	const WAIT_MS = 2_000;

	const readyState = $derived(session.isMember ? cachedPreviewsState() : null);
	const route = $derived(session.isMember ? cachedPreviewRoute() : null);
	const on = $derived(
		forum.settings?.features.link_previews !== false &&
			readyState?.data === 'ready' &&
			route?.data === true
	);

	/** The links of the text as it was when typing last paused. */
	let links = $state<string[]>([]);
	$effect(() => {
		const next = on ? previewLinks(body) : [];
		const t = setTimeout(() => (links = next), SETTLE_MS);
		return () => clearTimeout(t);
	});

	/** Links whose card the member dropped. */
	let dropped = $state<string[]>([]);
	/** What each link got: a draft, null (no preview), or 'loading'. */
	const results = new SvelteMap<string, PreviewDraft | null | 'loading'>();
	let busyUntil = $state(0);
	let pumping = false;

	const wanted = $derived(links.filter((u) => !dropped.includes(u)));

	/** Asks for the wanted links without an answer, one at a time. */
	async function pump(): Promise<void> {
		if (pumping) return;
		pumping = true;
		try {
			for (;;) {
				if (Date.now() < busyUntil) return;
				const next = wanted.find((u) => !results.has(u));
				if (!next) return;
				const known = knownPreview(next);
				if (known !== undefined) {
					results.set(next, known);
					continue;
				}
				results.set(next, 'loading');
				const r = await fetchPreview(next);
				if (r === 'busy') {
					results.delete(next);
					busyUntil = Date.now() + BUSY_MS;
					setTimeout(() => void pump(), BUSY_MS + 100);
					return;
				}
				if (r === 'wait') {
					// another box or tab of the member's is getting one: in a moment
					results.delete(next);
					setTimeout(() => void pump(), WAIT_MS);
					return;
				}
				results.set(next, typeof r === 'string' ? null : r);
			}
		} finally {
			pumping = false;
		}
	}

	$effect(() => {
		void wanted;
		untrack(() => void pump());
	});

	const shown = $derived(
		wanted
			.map((url) => ({ url, r: results.get(url) }))
			.filter((x): x is { url: string; r: PreviewDraft | 'loading' } => !!x.r)
	);

	// the cards kept, in the order of their links
	$effect(() => {
		const kept = shown.map((x) => x.r).filter((r): r is PreviewDraft => r !== 'loading');
		untrack(() => (previews = kept));
	});

	/** A shown picture's address (made once per file, let go when the box goes). */
	const pictureUrls: { file: File; url: string }[] = [];
	function pictureUrl(file: File): string {
		let made = pictureUrls.find((p) => p.file === file);
		if (!made) {
			made = { file, url: URL.createObjectURL(file) };
			pictureUrls.push(made);
		}
		return made.url;
	}
	$effect(() => () => {
		for (const p of pictureUrls) URL.revokeObjectURL(p.url);
		pictureUrls.length = 0;
	});

	function drop(url: string): void {
		dropped = [...dropped, url];
	}
</script>

{#if on && (shown.length || busyUntil > 0)}
	<div class="flex flex-col gap-2" data-testid="composer-link-previews">
		{#if shown.length}
			<ul class="flex flex-col gap-2" aria-label={$_('linkpreviews.composer_label')}>
				{#each shown as item (item.url)}
					{@const host = previewHost(item.url)}
					<li
						class="relative flex min-h-12 items-center gap-3 rounded-lg border border-border bg-background p-2.5 pe-11"
					>
						{#if item.r === 'loading'}
							<span role="status" class="flex items-center gap-2 text-xs text-muted-foreground">
								<LoaderIcon class="size-3.5 animate-spin" aria-hidden="true" />
								<span dir="auto">{$_('linkpreviews.loading', { values: { host } })}</span>
							</span>
						{:else}
							{#if item.r.picture}
								<img
									src={pictureUrl(item.r.picture)}
									alt=""
									class="size-16 shrink-0 rounded-md bg-muted object-cover"
								/>
							{/if}
							<div class="flex min-w-0 flex-col gap-0.5">
								<span class="truncate text-xs text-muted-foreground" dir="auto"
									>{item.r.site && item.r.site !== host ? `${item.r.site} · ${host}` : host}</span
								>
								{#if item.r.title}
									<span class="line-clamp-1 text-sm font-medium" dir="auto">{item.r.title}</span>
								{/if}
								{#if item.r.description}
									<span class="line-clamp-2 text-xs text-muted-foreground" dir="auto"
										>{item.r.description}</span
									>
								{/if}
							</div>
						{/if}
						<Button
							variant="ghost"
							size="icon-sm"
							class="absolute end-1.5 top-1.5"
							aria-label={$_('linkpreviews.remove', { values: { host } })}
							title={$_('linkpreviews.remove', { values: { host } })}
							onclick={() => drop(item.url)}
							{disabled}
						>
							<XIcon aria-hidden="true" />
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
		{#if busyUntil > 0 && wanted.some((u) => !results.has(u))}
			<p class="text-xs text-muted-foreground" role="status">{$_('linkpreviews.busy')}</p>
		{/if}
	</div>
{/if}
