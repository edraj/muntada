<!--
  Admin › Settings › Site address & indexing: canonical public URL, allow_indexing switch,
  tag indexing + minimum thread threshold, AI crawler policy, default social share image upload
  (`social_image`), and custom robots.txt rules with live generated preview.
  Saved on its own (outside the main settings form). Waits for `SEO_READY` ("Update forum").
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import ImageIcon from '@lucide/svelte/icons/image';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import UploadIcon from '@lucide/svelte/icons/upload';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Switch } from '$lib/components/ui/switch';
	import {
		BRAND_ASSET_ACCEPT,
		removeBrandAsset,
		updateSettings,
		uploadBrandAsset
	} from '$lib/forum/admin/settingsAdmin';
	import { cachedSeoState } from '$lib/forum/seo';
	import {
		CUSTOM_ROBOTS_MAX,
		TAG_MIN_THREADS_MAX,
		canonicalOrigin,
		normalizeOrigin,
		normalizeSeoSettings,
		seoErrors,
		type AiCrawlersPolicy,
		type SeoSettings
	} from '$lib/model/seo';
	import { absoluteUrl, robotsTxt } from '$lib/seo/head';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	const uid = $props.id();
	const ready = $derived(cachedSeoState());
	const needsUpdate = $derived(ready.data === 'needs_update');
	const off = $derived(ready.data !== 'ready');

	interface IndexingDraft {
		public_url: string;
		allow_indexing: boolean;
		index_tags: boolean;
		tag_min_threads: number;
		ai_crawlers: AiCrawlersPolicy;
		custom_robots: string;
	}

	let form = $state<IndexingDraft | null>(null);
	let saved = $state('');
	let busy = $state(false);
	let assetBusy = $state(false);
	let errors = $state<string[]>([]);

	function fromSeo(s: SeoSettings | undefined): IndexingDraft {
		const n = normalizeSeoSettings(s);
		return {
			public_url: n.public_url ?? '',
			allow_indexing: n.allow_indexing,
			index_tags: n.index_tags,
			tag_min_threads: n.tag_min_threads,
			ai_crawlers: n.ai_crawlers,
			custom_robots: n.custom_robots
		};
	}

	function load(s: SeoSettings | undefined): void {
		form = fromSeo(s);
		saved = JSON.stringify(form);
		errors = [];
	}

	$effect(() => {
		if (!form && forum.settings) load(forum.settings.seo);
	});

	const dirty = $derived(form !== null && JSON.stringify(form) !== saved);

	const previewRobots = $derived.by(() => {
		if (!form) return '';
		const closed = (forum.settings?.access.require_login_to_read ?? false) || !form.allow_indexing;
		if (closed) return robotsTxt({ closed: true });
		const origin =
			normalizeOrigin(form.public_url) ??
			canonicalOrigin(
				forum.settings?.seo,
				typeof location !== 'undefined' ? location.origin : 'https://forum.example'
			);
		return robotsTxt({
			sitemap: absoluteUrl(origin, '/sitemap.xml'),
			aiCrawlers: form.ai_crawlers,
			customRobots: form.custom_robots
		});
	});

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form || off) return;
		const draft = $state.snapshot(form) as IndexingDraft;
		const pubTrim = draft.public_url.trim();
		const merged: SeoSettings = {
			...normalizeSeoSettings(forum.settings?.seo),
			public_url: pubTrim ? (normalizeOrigin(pubTrim) ?? pubTrim) : null,
			allow_indexing: draft.allow_indexing,
			index_tags: draft.index_tags,
			tag_min_threads: Number(draft.tag_min_threads),
			ai_crawlers: draft.ai_crawlers,
			custom_robots: draft.custom_robots
		};
		errors = seoErrors(merged);
		if (errors.length) return;
		busy = true;
		try {
			const next = await updateSettings((cur) => {
				const base = normalizeSeoSettings(cur.seo);
				return {
					...cur,
					seo: {
						...base,
						public_url: normalizeOrigin(pubTrim),
						allow_indexing: draft.allow_indexing,
						index_tags: draft.index_tags,
						tag_min_threads: Math.trunc(Number(draft.tag_min_threads)),
						ai_crawlers: draft.ai_crawlers,
						custom_robots: draft.custom_robots.trim()
					}
				};
			});
			load(next.seo);
			await forum.load();
			toast.success($_('seo.saved'));
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}

	async function pickSocial(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
		const file = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (!file) return;
		assetBusy = true;
		try {
			await uploadBrandAsset('social_image', file);
			await forum.load();
			toast.success($_('customize.uploaded'));
		} catch (err) {
			notifyError(err);
		} finally {
			assetBusy = false;
		}
	}

	async function removeSocial(): Promise<void> {
		assetBusy = true;
		try {
			await removeBrandAsset('social_image');
			await forum.load();
			toast.success($_('seo.social_image_removed'));
		} catch (err) {
			notifyError(err);
		} finally {
			assetBusy = false;
		}
	}

	const radioCard =
		'flex cursor-pointer items-center gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50';
</script>

<Card.Root data-testid="seo-indexing-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<GlobeIcon class="size-4" aria-hidden="true" />
			{$_('seo.indexing_title')}
		</Card.Title>
		<Card.Description>{$_('seo.indexing_desc')}</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if needsUpdate}
			<div class="mb-4">
				<MemberTagsUpdateHint text={$_('seo.needs_update')} />
			</div>
		{/if}
		{#if form}
			<form class="flex flex-col gap-5" onsubmit={save} novalidate>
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

				<div class="flex flex-col gap-1.5">
					<label for="{uid}-public-url" class="text-sm font-medium">
						{$_('seo.public_url_label')}
					</label>
					<div class="flex flex-wrap items-center gap-2">
						<Input
							id="{uid}-public-url"
							type="url"
							dir="ltr"
							class="min-w-0 flex-1 font-mono"
							placeholder="https://forum.example.com"
							disabled={off || busy}
							bind:value={form.public_url}
							data-testid="seo-public-url"
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={off || busy}
							onclick={() => form && (form.public_url = location.origin)}
						>
							{$_('seo.public_url_use_current')}
						</Button>
					</div>
					<p class="text-xs text-muted-foreground">{$_('seo.public_url_hint')}</p>
				</div>

				<div class="flex items-start justify-between gap-4">
					<div class="flex flex-col gap-0.5">
						<label for="{uid}-allow" class="text-sm font-medium">
							{$_('seo.allow_indexing_label')}
						</label>
						<p class="text-xs text-muted-foreground">{$_('seo.allow_indexing_hint')}</p>
					</div>
					<Switch
						id="{uid}-allow"
						disabled={off || busy}
						bind:checked={form.allow_indexing}
						data-testid="seo-allow-indexing"
					/>
				</div>

				<div class="flex flex-col gap-3 border-t border-border pt-4">
					<div class="flex items-start justify-between gap-4">
						<div class="flex flex-col gap-0.5">
							<label for="{uid}-tags" class="text-sm font-medium">
								{$_('seo.index_tags_label')}
							</label>
							<p class="text-xs text-muted-foreground">{$_('seo.index_tags_hint')}</p>
						</div>
						<Switch id="{uid}-tags" disabled={off || busy} bind:checked={form.index_tags} />
					</div>
					{#if form.index_tags}
						<div class="flex max-w-xs flex-col gap-1.5 ps-1">
							<label for="{uid}-tag-min" class="text-sm font-medium">
								{$_('seo.tag_min_label')}
							</label>
							<Input
								id="{uid}-tag-min"
								type="number"
								min={1}
								max={TAG_MIN_THREADS_MAX}
								step={1}
								dir="ltr"
								class="tabular-nums"
								disabled={off || busy}
								bind:value={form.tag_min_threads}
							/>
						</div>
					{/if}
				</div>

				<fieldset class="flex flex-col gap-2 border-t border-border pt-4" disabled={off || busy}>
					<legend class="mb-1 text-sm font-medium">{$_('seo.ai_crawlers_label')}</legend>
					<p class="text-xs text-muted-foreground">{$_('seo.ai_crawlers_hint')}</p>
					<div class="flex flex-wrap gap-2">
						{#each ['allow', 'disallow'] as const as policy (policy)}
							<label class={radioCard}>
								<input
									type="radio"
									class="size-4 accent-primary"
									name="{uid}-ai"
									value={policy}
									bind:group={form.ai_crawlers}
								/>
								{$_(`seo.ai_crawlers_${policy}`)}
							</label>
						{/each}
					</div>
				</fieldset>

				<div class="flex flex-wrap items-center gap-3 border-t border-border pt-4">
					<div
						class="flex h-12 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted"
					>
						{#if forum.socialImage}
							<img src={forum.socialImage} alt="" class="size-full object-cover" />
						{:else}
							<ImageIcon class="size-5 text-muted-foreground" aria-hidden="true" />
						{/if}
					</div>
					<div class="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
						<span class="text-sm font-medium">{$_('seo.social_image_label')}</span>
						<span class="text-xs text-muted-foreground">{$_('seo.social_image_hint')}</span>
					</div>
					{#if forum.socialImage}
						<Button
							type="button"
							variant="ghost"
							class="shrink-0 text-destructive hover:text-destructive"
							disabled={assetBusy}
							onclick={removeSocial}
						>
							<TrashIcon aria-hidden="true" />
							{$_('authpage.background_remove')}
						</Button>
					{/if}
					<label
						class={cn(
							'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
							assetBusy && 'pointer-events-none opacity-50'
						)}
					>
						<UploadIcon class="size-4" aria-hidden="true" />
						{forum.socialImage ? $_('customize.replace') : $_('customize.upload')}
						<input
							type="file"
							class="sr-only"
							accept={BRAND_ASSET_ACCEPT}
							disabled={assetBusy}
							onchange={pickSocial}
						/>
					</label>
				</div>

				<div class="flex flex-col gap-2 border-t border-border pt-4">
					<label for="{uid}-robots" class="text-sm font-medium">
						{$_('seo.custom_robots_label')}
					</label>
					<textarea
						id="{uid}-robots"
						rows={4}
						dir="ltr"
						maxlength={CUSTOM_ROBOTS_MAX}
						disabled={off || busy}
						bind:value={form.custom_robots}
						class="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
					></textarea>
					<p class="text-xs text-muted-foreground">{$_('seo.custom_robots_hint')}</p>
					<div class="flex flex-col gap-1">
						<span class="text-xs font-medium text-muted-foreground">{$_('seo.robots_preview')}</span
						>
						<pre
							dir="ltr"
							class="max-h-48 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs text-foreground"
							data-testid="seo-robots-preview">{previewRobots}</pre>
					</div>
				</div>

				<div class="flex items-center justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						disabled={!dirty || busy}
						onclick={() => load(forum.settings?.seo)}
					>
						{$_('seo.discard')}
					</Button>
					<Button type="submit" disabled={!dirty || busy || off} data-testid="seo-indexing-save">
						{busy ? $_('seo.saving') : $_('seo.save')}
					</Button>
				</div>
			</form>
		{/if}
	</Card.Content>
</Card.Root>
