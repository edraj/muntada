<!--
  Admin › Settings › Auto-moderation (model/automod.ts): blocked words (a post with one is
  refused, an edit that adds one undone), held words (a new post with one waits in the approval
  queue) and links from new members (held while their author has fewer than N posts), saved on
  their own in /automod/rules, which only staff read. The montada_automod dmart plugin applies
  them; the card says whether it runs. Until "Update forum" wrote its marker the card says so and
  turns its controls off.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ShieldAlertIcon from '@lucide/svelte/icons/shield-alert';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Switch } from '$lib/components/ui/switch';
	import { getConfig } from '$lib/config';
	import { formatNumber } from '$lib/format';
	import { saveAutomodRules } from '$lib/forum/admin/automodAdmin';
	import { serverPlugins } from '$lib/forum/admin/plugins';
	import { cachedAutomodState, loadAutomodRules } from '$lib/forum/automod';
	import { i18n } from '$lib/i18n';
	import {
		LINKS_DEFAULT_POSTS,
		LINKS_MAX_POSTS,
		LINKS_MIN_POSTS,
		automodErrors,
		wordLines,
		type AutomodRules
	} from '$lib/model/automod';
	import { forum } from '$lib/state/forum.svelte';

	const uid = $props.id();
	const ready = $derived(cachedAutomodState());
	const needsUpdate = $derived(ready.data === 'needs_update');
	const off = $derived(ready.data !== 'ready');

	interface Form {
		blocked: string;
		held: string;
		links: boolean;
		posts: number;
	}
	let form = $state<Form | null>(null);
	let saved = $state('');
	let busy = $state(false);
	let errors = $state<string[]>([]);
	let loadError = $state(false);

	function load(r: AutomodRules): void {
		form = {
			blocked: r.blocked.join('\n'),
			held: r.held.join('\n'),
			links: r.links_min_posts !== null,
			posts: r.links_min_posts ?? LINKS_DEFAULT_POSTS
		};
		saved = JSON.stringify(rulesOf(form));
		errors = [];
	}

	function rulesOf(f: Form): AutomodRules {
		return {
			blocked: wordLines(f.blocked),
			held: wordLines(f.held),
			links_min_posts: f.links ? Number(f.posts) : null
		};
	}

	// the rules once the forum is ready for them (a forum before "Update forum" has none)
	$effect(() => {
		if (ready.data !== 'ready' || form || loadError) return;
		loadAutomodRules().then(load, (e) => {
			loadError = true;
			notifyError(e);
		});
	});

	/** Who applies the rules: the plugin (`server`), nobody (`page`), or it can't be read. */
	let enforcement = $state<'server' | 'page' | null | 'loading'>('loading');
	$effect(() => {
		let gone = false;
		serverPlugins(getConfig().space).then(
			(s) => {
				if (!gone)
					enforcement = s ? (s.running.includes('montada_automod') ? 'server' : 'page') : null;
			},
			() => {
				if (!gone) enforcement = null;
			}
		);
		return () => {
			gone = true;
		};
	});

	const dirty = $derived(form !== null && JSON.stringify(rulesOf(form)) !== saved);
	const counts = $derived(
		form ? { blocked: wordLines(form.blocked).length, held: wordLines(form.held).length } : null
	);

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form || off) return;
		const next = rulesOf(form);
		errors = automodErrors(next);
		if (errors.length) return;
		busy = true;
		try {
			await saveAutomodRules(next);
			load(next);
			await forum.load();
			toast.success($_('automod.saved'));
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}

	const areaClass =
		'min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30';
</script>

<Card.Root data-testid="automod-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<ShieldAlertIcon class="size-4" aria-hidden="true" />
			{$_('automod.admin_title')}
		</Card.Title>
		<Card.Description>{$_('automod.admin_intro')}</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-4">
		{#if needsUpdate}
			<MemberTagsUpdateHint text={$_('automod.needs_update')} />
		{:else if enforcement === 'loading'}
			<Skeleton class="h-5 w-2/3" />
		{:else}
			<p
				class="flex items-start gap-2 text-sm text-muted-foreground"
				data-testid="automod-enforcement"
				data-enforcement={enforcement ?? 'unknown'}
			>
				{#if enforcement === 'server'}
					<ShieldCheckIcon class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
				{:else}
					<ShieldAlertIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
				{/if}
				<span>{$_(`automod.enforced_${enforcement ?? 'unknown'}`)}</span>
			</p>
		{/if}

		{#if ready.data === 'ready' && !form && !loadError}
			<Skeleton class="h-40 w-full rounded-lg" />
		{:else if form}
			<form class="flex flex-col gap-4" onsubmit={save} novalidate>
				{#if errors.length}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<ul class="list-inside list-disc space-y-1">
							{#each errors as err (err)}<li>{$_(err)}</li>{/each}
						</ul>
					</div>
				{/if}

				{#each ['blocked', 'held'] as const as list (list)}
					<div class="flex flex-col gap-1.5">
						<div class="flex flex-wrap items-baseline justify-between gap-2">
							<label for="{uid}-{list}" class="text-sm font-medium">
								{$_(`automod.${list}_label`)}
							</label>
							<span class="text-xs text-muted-foreground tabular-nums">
								{$_('automod.count', {
									values: { count: counts?.[list] ?? 0 }
								})}
							</span>
						</div>
						<textarea
							id="{uid}-{list}"
							bind:value={form[list]}
							rows="5"
							disabled={off || busy}
							dir="auto"
							spellcheck="false"
							aria-describedby="{uid}-{list}-hint"
							data-testid="automod-{list}"
							class={areaClass}></textarea>
						<p id="{uid}-{list}-hint" class="text-xs text-muted-foreground">
							{$_(`automod.${list}_hint`)}
						</p>
					</div>
				{/each}

				<div class="flex flex-col gap-3 rounded-lg border border-border p-3">
					<div class="flex items-start justify-between gap-4">
						<div class="flex flex-col gap-0.5">
							<label for="{uid}-links" class="text-sm font-medium"
								>{$_('automod.links_label')}</label
							>
							<p class="text-xs text-muted-foreground">{$_('automod.links_hint')}</p>
						</div>
						<Switch
							id="{uid}-links"
							bind:checked={form.links}
							disabled={off || busy}
							data-testid="automod-links"
						/>
					</div>
					{#if form.links}
						<div class="flex items-center gap-3">
							<label for="{uid}-posts" class="text-sm">{$_('automod.links_posts')}</label>
							<input
								id="{uid}-posts"
								type="number"
								min={LINKS_MIN_POSTS}
								max={LINKS_MAX_POSTS}
								step="1"
								bind:value={form.posts}
								disabled={off || busy}
								data-testid="automod-posts"
								class="h-9 w-24 rounded-lg border border-input bg-background px-2.5 text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
							/>
							<span class="text-xs text-muted-foreground">
								{formatNumber(LINKS_MIN_POSTS, i18n.locale)}–{formatNumber(
									LINKS_MAX_POSTS,
									i18n.locale
								)}
							</span>
						</div>
					{/if}
				</div>

				<div class="flex justify-end">
					<Button type="submit" disabled={!dirty || busy || off} data-testid="automod-save">
						{busy ? $_('automod.saving') : $_('automod.save')}
					</Button>
				</div>
			</form>
		{/if}
	</Card.Content>
</Card.Root>
