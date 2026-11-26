<!--
  A live sample of the forum (header, thread rows, a post and the reply composer) styled ONLY
  by a <style> generated with themeToCss and scoped to this pane's unique class; the page's
  theme (and document.documentElement) is untouched until the admin saves.
  Props: theme (ForumTheme being edited), mode ('light' | 'dark'), name (forum name),
  layout? ('default' | 'classic' | 'saha' | 'jawab' | 'halqa', the sample's shape), logo? (logo URL
  or null).
  Module export: previewCss(theme, mode, scope) → that scoped CSS.
-->
<script lang="ts" module>
	import type { LayoutKey } from '$lib/layouts/keys';
	import type { ForumTheme } from '$lib/model/types';
	import { themeToCss } from '$lib/theme/css';

	/**
	 * The pane's CSS: every rule scoped to `.<scope>`, and both blocks carry the shown mode's
	 * tokens, so the pane ignores the page's own .dark class.
	 */
	export function previewCss(theme: ForumTheme, mode: 'light' | 'dark', scope: string): string {
		return themeToCss({ ...theme, light: theme[mode], dark: theme[mode] }, `.${scope}`);
	}
</script>

<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CircleCheckBigIcon from '@lucide/svelte/icons/circle-check-big';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import PinIcon from '@lucide/svelte/icons/pin';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { FONTS, READING_FONTS } from '$lib/theme/fonts';

	interface Props {
		theme: ForumTheme;
		mode: 'light' | 'dark';
		name: string;
		layout?: LayoutKey;
		logo?: string | null;
	}

	let { theme, mode, name, layout = 'default', logo = null }: Props = $props();

	const scope = `montada-preview-${Math.random().toString(36).slice(2, 10)}`;
	const css = $derived(previewCss(theme, mode, scope));

	// One <style> in <head> whose every rule is scoped to this pane's unique class.
	let styleEl: HTMLStyleElement | null = null;

	$effect(() => {
		styleEl ??= document.head.appendChild(document.createElement('style'));
		styleEl.dataset.montadaPreview = scope;
		styleEl.textContent = css;
	});

	$effect(() => () => {
		styleEl?.remove();
		styleEl = null;
	});

	$effect(() => {
		for (const font of [FONTS[theme.font], READING_FONTS[theme.readingFont]]) {
			font?.load().catch(() => {
				// the fallback stack still renders
			});
		}
	});

	const threads = [
		{
			title: 'customize.preview_thread_1',
			cat: 'customize.preview_cat_general',
			replies: 12,
			pinned: true,
			color: 'var(--primary)'
		},
		{
			title: 'customize.preview_thread_2',
			cat: 'customize.preview_cat_qa',
			replies: 3,
			pinned: false,
			color: 'var(--accent-foreground)'
		},
		{
			title: 'customize.preview_thread_3',
			cat: 'customize.preview_cat_news',
			replies: 0,
			pinned: false,
			color: 'var(--muted-foreground)'
		}
	];
	const answerStates = [
		{
			state: 'accepted',
			count: 3,
			cls: 'border-success bg-success text-background',
			title: threads[0].title,
			cat: threads[0].cat
		},
		{
			state: 'answered',
			count: 1,
			cls: 'border-success text-success',
			title: threads[1].title,
			cat: threads[1].cat
		},
		{
			state: 'none',
			count: 0,
			cls: 'border-destructive text-destructive',
			title: threads[2].title,
			cat: threads[2].cat
		}
	];
	const initial = $derived((name.trim()[0] ?? 'M').toUpperCase());
</script>

<div
	class="{scope} overflow-hidden rounded-xl border border-border bg-background font-sans text-foreground shadow-sm"
	aria-label={$_('customize.preview')}
	role="img"
>
	{#if layout === 'classic'}
		<!-- navigation band -->
		<div
			data-testid="preview-classic"
			class="flex items-center gap-2 bg-primary px-3 py-2 text-primary-foreground"
		>
			<span class="truncate text-sm font-semibold">{name}</span>
			<span class="text-xs">{$_('customize.preview_latest')}</span>
			<span class="text-xs">{$_('customize.preview_categories')}</span>
			<span class="ms-auto flex items-center gap-1 text-xs">
				<SearchIcon class="size-3.5" aria-hidden="true" />
				{$_('customize.preview_search')}
			</span>
		</div>
		<div class="p-3">
			<div class="overflow-hidden rounded-lg border border-border bg-card text-card-foreground">
				<div class="border-b border-border bg-muted px-3 py-1.5 text-xs font-semibold">
					{$_('customize.preview_cat_general')}
				</div>
				<ul class="divide-y divide-border">
					{#each threads.slice(0, 2) as t (t.title)}
						<li class="flex items-center gap-3 px-3 py-2.5">
							<span class="size-2 shrink-0 rounded-full" style:background={t.color}></span>
							<span class="min-w-0 flex-1 truncate text-sm font-medium">{$_(t.cat)}</span>
							<span class="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
								<MessageSquareIcon class="size-3.5" aria-hidden="true" />
								{$_('customize.preview_replies', { values: { count: t.replies } })}
							</span>
						</li>
					{/each}
				</ul>
			</div>
		</div>
	{:else if layout === 'saha'}
		<!-- header -->
		<div
			class="flex items-center gap-2 border-b border-border bg-card px-3 py-2 text-card-foreground"
		>
			{#if logo}
				<img src={logo} alt="" class="size-6 rounded-md object-contain" />
			{:else}
				<span
					class="flex size-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground"
					>{initial}</span
				>
			{/if}
			<span class="truncate text-sm font-semibold">{name}</span>
			<span class="ms-auto flex items-center gap-1 text-xs text-muted-foreground">
				<SearchIcon class="size-3.5" aria-hidden="true" />
				{$_('customize.preview_search')}
			</span>
		</div>
		<div data-testid="preview-saha" class="flex gap-3 p-3">
			<!-- feed: two cards, each with a title, an excerpt and a picture -->
			<div class="flex min-w-0 flex-1 flex-col gap-3">
				{#each threads.slice(0, 2) as t (t.title)}
					<article
						class="flex gap-3 rounded-lg border border-border bg-card p-3 text-card-foreground"
					>
						<div class="flex min-w-0 flex-1 flex-col gap-1.5">
							<span class="flex items-center gap-1.5 text-xs text-muted-foreground">
								<span class="size-1.5 rounded-full" style:background={t.color}></span>
								{$_(t.cat)}
							</span>
							<span class="truncate text-sm font-semibold">{$_(t.title)}</span>
							<p class="line-clamp-2 text-xs text-muted-foreground">
								{$_('customize.preview_post_body')}
							</p>
							<span class="flex items-center gap-1 text-xs text-muted-foreground">
								<MessageSquareIcon class="size-3.5" aria-hidden="true" />
								{$_('customize.preview_replies', { values: { count: t.replies } })}
							</span>
						</div>
						<span class="h-16 w-20 shrink-0 rounded-md bg-muted" aria-hidden="true"></span>
					</article>
				{/each}
			</div>
			<!-- side column -->
			<aside
				class="hidden w-1/3 shrink-0 flex-col gap-2 rounded-lg border border-border bg-muted p-3 text-xs sm:flex"
			>
				<span class="font-semibold text-foreground">{name}</span>
				<span class="h-1.5 rounded-full bg-foreground/30"></span>
				<span class="h-1.5 w-2/3 rounded-full bg-muted-foreground/40"></span>
				<span class="text-muted-foreground">{$_('customize.preview_categories')}</span>
			</aside>
		</div>
	{:else if layout === 'jawab'}
		<!-- header -->
		<div
			class="flex items-center gap-2 border-b border-border bg-card px-3 py-2 text-card-foreground"
		>
			{#if logo}
				<img src={logo} alt="" class="size-6 rounded-md object-contain" />
			{:else}
				<span
					class="flex size-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground"
					>{initial}</span
				>
			{/if}
			<span class="truncate text-sm font-semibold">{name}</span>
			<span class="ms-auto flex items-center gap-1 text-xs text-muted-foreground">
				<SearchIcon class="size-3.5" aria-hidden="true" />
				{$_('customize.preview_search')}
			</span>
		</div>
		<!-- question rows: an answer box at the start, in the three states -->
		<ul data-testid="preview-jawab" class="divide-y divide-border">
			{#each answerStates as a (a.state)}
				<li class="flex items-center gap-3 px-3 py-2.5">
					<span
						data-answer={a.state}
						class="flex size-10 shrink-0 flex-col items-center justify-center rounded-md border text-xs font-semibold {a.cls}"
					>
						{a.count}
					</span>
					<div class="flex min-w-0 flex-1 flex-col gap-1">
						<span class="truncate text-sm font-medium">{$_(a.title)}</span>
						<span class="text-xs text-muted-foreground">{$_(a.cat)}</span>
					</div>
				</li>
			{/each}
		</ul>
	{:else if layout === 'halqa'}
		<!-- the icon rail, the conversation list and the chat: bubbles over a docked reply field -->
		<div data-testid="preview-halqa" class="flex h-64">
			<div
				class="flex w-10 shrink-0 flex-col items-center gap-2 border-e border-border bg-card py-3"
			>
				{#if logo}
					<img src={logo} alt="" class="size-6 rounded-md object-contain" />
				{:else}
					<span
						class="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
						>{initial}</span
					>
				{/if}
				<span class="size-5 rounded-md bg-accent"></span>
				<span class="size-5 rounded-md bg-muted"></span>
			</div>
			<ul class="w-2/5 shrink-0 border-e border-border bg-card p-1.5 text-card-foreground">
				{#each threads as t, i (t.title)}
					<li
						data-conversation
						class="flex items-center gap-2 rounded-lg px-1.5 py-1.5 {i === 0
							? 'bg-accent text-accent-foreground'
							: ''}"
					>
						<span class="size-6 shrink-0 rounded-full bg-secondary"></span>
						<span class="flex min-w-0 flex-col">
							<span class="truncate text-xs font-semibold">{$_(t.title)}</span>
							<span class="truncate text-[10px] {i === 0 ? '' : 'text-muted-foreground'}"
								>{$_('customize.preview_author')}: {$_('customize.preview_post_body')}</span
							>
						</span>
					</li>
				{/each}
			</ul>
			<div class="flex min-w-0 flex-1 flex-col justify-end gap-2 p-2.5 text-xs">
				<p
					class="max-w-[85%] rounded-2xl rounded-es-md border border-border bg-card px-2.5 py-1.5 text-card-foreground"
				>
					{$_('customize.preview_post_body')}
				</p>
				<p
					data-mine
					class="max-w-[70%] self-end rounded-2xl rounded-ee-md bg-accent px-2.5 py-1.5 text-accent-foreground"
				>
					{$_('customize.preview_thread_1')}
				</p>
				<span class="rounded-full bg-muted px-3 py-1.5 text-muted-foreground"
					>{$_('customize.preview_reply_placeholder')}</span
				>
			</div>
		</div>
	{:else}
		<!-- header -->
		<div
			class="flex items-center gap-2 border-b border-border bg-card px-3 py-2 text-card-foreground"
		>
			{#if logo}
				<img src={logo} alt="" class="size-6 rounded-md object-contain" />
			{:else}
				<span
					class="flex size-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground"
					>{initial}</span
				>
			{/if}
			<span class="truncate text-sm font-semibold">{name}</span>
			<span
				class="ms-auto hidden h-7 w-40 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs text-muted-foreground sm:flex"
			>
				<SearchIcon class="size-3.5" aria-hidden="true" />
				{$_('customize.preview_search')}
			</span>
			<span
				class="ms-auto flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground sm:ms-0"
			>
				<PlusIcon class="size-3.5" aria-hidden="true" />
				{$_('customize.preview_new_thread')}
			</span>
		</div>

		<div class="flex flex-col gap-3 p-3">
			<!-- tabs -->
			<div class="flex w-fit gap-1 rounded-lg bg-muted p-1 text-xs">
				<span class="rounded-md bg-background px-2.5 py-1 font-medium text-foreground shadow-sm">
					{$_('customize.preview_latest')}
				</span>
				<span class="px-2.5 py-1 text-muted-foreground">{$_('customize.preview_categories')}</span>
			</div>

			<!-- thread rows -->
			<ul class="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
				{#each threads as t (t.title)}
					<li class="flex items-center gap-3 px-3 py-2.5">
						<span
							class="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-[0.65rem] font-semibold text-secondary-foreground"
							>{initial}</span
						>
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<span
								class="flex items-center gap-1.5 truncate text-sm font-medium text-card-foreground"
							>
								{#if t.pinned}<PinIcon
										class="size-3.5 shrink-0 text-primary"
										aria-hidden="true"
									/>{/if}
								{$_(t.title)}
							</span>
							<span class="flex items-center gap-2 text-xs text-muted-foreground">
								<span class="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
									<span class="size-1.5 rounded-full" style:background={t.color}></span>
									{$_(t.cat)}
								</span>
								{#if t.pinned}
									<span class="rounded-full bg-accent px-2 py-0.5 text-accent-foreground">
										{$_('customize.preview_pinned')}
									</span>
								{/if}
							</span>
						</div>
						<span class="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
							<MessageSquareIcon class="size-3.5" aria-hidden="true" />
							{$_('customize.preview_replies', { values: { count: t.replies } })}
						</span>
					</li>
				{/each}
				<li
					class="flex items-center gap-3 bg-highlight px-3 py-2.5 text-sm text-highlight-foreground"
				>
					{$_('theme2.preview_highlighted')}
				</li>
			</ul>

			<!-- a post -->
			<article
				class="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground"
			>
				<header class="flex items-center gap-2 text-xs">
					<span
						class="flex size-6 items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground"
						>{$_('customize.preview_author').slice(0, 1)}</span
					>
					<span class="font-medium">{$_('customize.preview_author')}</span>
					<span class="text-muted-foreground">· {$_('customize.preview_time')}</span>
					<span
						class="ms-auto inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary"
					>
						<CircleCheckBigIcon class="size-3" aria-hidden="true" />
						{$_('customize.preview_accepted')}
					</span>
				</header>
				<p class="font-read text-[17.5px] leading-[1.8]">{$_('customize.preview_post_body')}</p>
			</article>

			<!-- composer -->
			<div class="flex items-end gap-2">
				<div
					class="min-h-14 flex-1 rounded-lg border border-ring bg-background p-2 text-sm text-muted-foreground ring-3 ring-ring/30"
				>
					{$_('customize.preview_reply_placeholder')}
				</div>
				<span
					class="flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
				>
					{$_('customize.preview_reply')}
				</span>
			</div>
		</div>
	{/if}
</div>
