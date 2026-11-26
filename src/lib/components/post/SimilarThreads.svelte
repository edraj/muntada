<!--
  "Similar threads" under the new-thread form's title (forum/similar.ts): once the title has 3
  words or 12 characters and typing pauses (400 ms), up to five threads the reader can open that
  look like it, the chosen category's first. Each opens in a new tab, so the draft stays. Nothing
  at all shows while there are no matches, or when the search fails; only the latest title's
  answer is shown.
  Props: title, category (the chosen one, if any).
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import { pickText } from '$lib/format';
	import { findSimilar, SIMILAR_DELAY_MS, similarWords } from '$lib/forum/similar';
	import { i18n } from '$lib/i18n';
	import { threadUrl } from '$lib/model/paths';
	import type { Category, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		title: string;
		category?: Category;
	}

	let { title, category }: Props = $props();

	const uid = $props.id();
	let found = $state<Thread[]>([]);
	let seq = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const scopes = $derived(session.access.scopes);
	const words = $derived(similarWords(title).join(' '));
	/** What the search depends on (a string: the same words, category and scopes ask nothing). */
	const key = $derived(
		words ? [words, category ? `${category.tier}/${category.key}` : '', ...scopes].join('|') : ''
	);

	$effect(() => {
		if (!key) {
			seq++;
			if (timer) clearTimeout(timer);
			timer = null;
			found = [];
			return;
		}
		const mine = ++seq;
		const ask = untrack(() => ({
			title,
			category: category ? { key: category.key, tier: category.tier } : null,
			scopes: [...scopes]
		}));
		if (timer) clearTimeout(timer);
		timer = setTimeout(async () => {
			timer = null;
			try {
				const list = await findSimilar(ask.title, ask);
				if (mine === seq) found = list;
			} catch {
				if (mine === seq) found = [];
			}
		}, SIMILAR_DELAY_MS);
	});

	onDestroy(() => {
		seq++;
		if (timer) clearTimeout(timer);
	});

	const catName = (key: string) => {
		const c = forum.category(key);
		return c ? pickText(c.name, i18n.locale) || c.key : key;
	};
</script>

{#if found.length}
	<section
		class="rounded-lg border border-border bg-muted/40 px-3 py-2.5"
		aria-labelledby="{uid}-similar"
		data-testid="similar-threads"
	>
		<h2 id="{uid}-similar" class="text-xs font-semibold text-muted-foreground">
			{$_('similar.heading')}
		</h2>
		<ul class="mt-1.5 flex flex-col gap-1">
			{#each found as t (t.ref.subpath + '/' + t.shortname)}
				<li class="flex min-w-0 items-baseline gap-2 text-sm">
					<a
						href={href(threadUrl(t) as `/${string}`)}
						target="_blank"
						rel="noopener"
						class="inline-flex min-w-0 items-baseline gap-1 text-primary underline-offset-2 hover:underline"
					>
						<bdi class="truncate">{t.body.title}</bdi>
						<ExternalLinkIcon class="size-3 shrink-0 self-center opacity-70" aria-hidden="true" />
						<span class="sr-only">{$_('similar.new_tab')}</span>
					</a>
					<bdi class="shrink-0 text-xs text-muted-foreground">{catName(t.category)}</bdi>
				</li>
			{/each}
		</ul>
	</section>
{/if}
