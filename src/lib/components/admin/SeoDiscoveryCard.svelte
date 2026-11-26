<!--
  Admin › Settings › Search engine verification & instant discovery:
  - Google Search Console, Bing Webmaster Tools, and Yandex Webmaster verification meta tokens
  - IndexNow toggle + one-click key generate/rotate + server plugin badge & last ping status
  - Step-by-step Get Listed Checklist with 1-click copy of sitemap URL & external links
  Saved on its own (outside the main settings form). Waits for `SEO_READY` ("Update forum").
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import KeyRoundIcon from '@lucide/svelte/icons/key-round';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import SearchCheckIcon from '@lucide/svelte/icons/search-check';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Switch } from '$lib/components/ui/switch';
	import { getConfig } from '$lib/config';
	import { serverPlugins } from '$lib/forum/admin/plugins';
	import { updateSettings } from '$lib/forum/admin/settingsAdmin';
	import { cachedSeoState, cachedSeoStatus } from '$lib/forum/seo';
	import { formatNumber, formatRelative } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import {
		VERIFICATION_MAX,
		canonicalOrigin,
		generateIndexNowKey,
		normalizeSeoSettings,
		seoErrors,
		type SeoSettings
	} from '$lib/model/seo';
	import { absoluteUrl } from '$lib/seo/head';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';

	const uid = $props.id();
	const ready = $derived(cachedSeoState());
	const needsUpdate = $derived(ready.data === 'needs_update');
	const off = $derived(ready.data !== 'ready');

	const plugins = $derived(
		cached('admin:server-plugins', [], () => serverPlugins(getConfig().space), {
			maxAgeMs: 10 * 60_000
		})
	);
	const seoPluginActive = $derived(plugins.data?.running.includes('montada_seo') ?? false);
	const seoStatus = $derived(cachedSeoStatus());

	interface DiscoveryDraft {
		google: string;
		bing: string;
		yandex: string;
		indexnow_enabled: boolean;
		indexnow_key: string;
	}

	let form = $state<DiscoveryDraft | null>(null);
	let saved = $state('');
	let busy = $state(false);
	let errors = $state<string[]>([]);

	function fromSeo(s: SeoSettings | undefined): DiscoveryDraft {
		const n = normalizeSeoSettings(s);
		return {
			google: n.verification.google,
			bing: n.verification.bing,
			yandex: n.verification.yandex,
			indexnow_enabled: n.indexnow.enabled,
			indexnow_key: n.indexnow.key ?? ''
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
	const siteOrigin = $derived(
		canonicalOrigin(
			forum.settings?.seo,
			typeof location !== 'undefined' ? location.origin : 'https://forum.example'
		)
	);
	const sitemapUrl = $derived(absoluteUrl(siteOrigin, '/sitemap.xml'));

	function setIndexNow(on: boolean): void {
		if (!form) return;
		form.indexnow_enabled = on;
		if (on && !form.indexnow_key.trim()) {
			form.indexnow_key = generateIndexNowKey();
		}
	}

	function rotateKey(): void {
		if (!form) return;
		form.indexnow_key = generateIndexNowKey();
	}

	async function copyText(text: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			toast.success($_('seo.copied'));
		} catch {
			toast.error($_('seo.copy_failed'));
		}
	}

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form || off) return;
		const draft = $state.snapshot(form) as DiscoveryDraft;
		const keyTrim = draft.indexnow_key.trim();
		const merged: SeoSettings = {
			...normalizeSeoSettings(forum.settings?.seo),
			verification: {
				google: draft.google.trim(),
				bing: draft.bing.trim(),
				yandex: draft.yandex.trim()
			},
			indexnow: {
				enabled: draft.indexnow_enabled,
				key: keyTrim || null
			}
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
						verification: merged.verification,
						indexnow: merged.indexnow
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
</script>

<Card.Root data-testid="seo-discovery-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<SearchCheckIcon class="size-4" aria-hidden="true" />
			{$_('seo.discovery_title')}
		</Card.Title>
		<Card.Description>{$_('seo.discovery_desc')}</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-5">
		{#if needsUpdate}
			<MemberTagsUpdateHint text={$_('seo.needs_update')} />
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

				<div class="grid gap-4 sm:grid-cols-3">
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-google" class="text-sm font-medium">{$_('seo.verify_google')}</label>
						<Input
							id="{uid}-google"
							dir="ltr"
							class="font-mono text-xs"
							maxlength={VERIFICATION_MAX}
							disabled={off || busy}
							bind:value={form.google}
							data-testid="seo-verify-google"
						/>
						<p class="text-xs text-muted-foreground">{$_('seo.verify_google_hint')}</p>
					</div>
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-bing" class="text-sm font-medium">{$_('seo.verify_bing')}</label>
						<Input
							id="{uid}-bing"
							dir="ltr"
							class="font-mono text-xs"
							maxlength={VERIFICATION_MAX}
							disabled={off || busy}
							bind:value={form.bing}
							data-testid="seo-verify-bing"
						/>
						<p class="text-xs text-muted-foreground">{$_('seo.verify_bing_hint')}</p>
					</div>
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-yandex" class="text-sm font-medium">{$_('seo.verify_yandex')}</label>
						<Input
							id="{uid}-yandex"
							dir="ltr"
							class="font-mono text-xs"
							maxlength={VERIFICATION_MAX}
							disabled={off || busy}
							bind:value={form.yandex}
							data-testid="seo-verify-yandex"
						/>
						<p class="text-xs text-muted-foreground">{$_('seo.verify_yandex_hint')}</p>
					</div>
				</div>

				<div class="flex flex-col gap-3 border-t border-border pt-4">
					<div class="flex items-start justify-between gap-4">
						<div class="flex flex-col gap-0.5">
							<label for="{uid}-indexnow" class="text-sm font-medium">
								{$_('seo.indexnow_label')}
							</label>
							<p class="text-xs text-muted-foreground">{$_('seo.indexnow_hint')}</p>
						</div>
						<Switch
							id="{uid}-indexnow"
							disabled={off || busy}
							bind:checked={() => form?.indexnow_enabled ?? false, setIndexNow}
							data-testid="seo-indexnow-switch"
						/>
					</div>

					<div class="flex flex-wrap items-center gap-2 text-xs">
						<span
							class="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground"
						>
							{#if seoPluginActive}
								<CheckIcon class="size-3.5 text-success" aria-hidden="true" />
								{$_('seo.indexnow_plugin_active')}
							{:else}
								<KeyRoundIcon class="size-3.5 text-muted-foreground" aria-hidden="true" />
								{$_('seo.indexnow_plugin_inactive')}
							{/if}
						</span>
						{#if seoStatus.data?.lastPingAt}
							<span class="text-muted-foreground">
								{#if seoStatus.data.lastOk === false}
									{$_('seo.indexnow_last_ping_fail', {
										values: {
											when: formatRelative(seoStatus.data.lastPingAt, i18n.locale),
											error: seoStatus.data.lastError ?? ''
										}
									})}
								{:else}
									{$_('seo.indexnow_last_ping_ok', {
										values: {
											when: formatRelative(seoStatus.data.lastPingAt, i18n.locale),
											count: formatNumber(seoStatus.data.lastCount, i18n.locale)
										}
									})}
								{/if}
							</span>
						{/if}
					</div>

					{#if form.indexnow_enabled || form.indexnow_key}
						<div class="flex flex-col gap-1.5">
							<label for="{uid}-key" class="text-sm font-medium"
								>{$_('seo.indexnow_key_label')}</label
							>
							<div class="flex flex-wrap items-center gap-2">
								<Input
									id="{uid}-key"
									dir="ltr"
									class="min-w-0 flex-1 font-mono text-xs"
									disabled={off || busy}
									bind:value={form.indexnow_key}
									data-testid="seo-indexnow-key"
								/>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={off || busy}
									onclick={rotateKey}
								>
									<RefreshCwIcon class="size-3.5" aria-hidden="true" />
									{form.indexnow_key ? $_('seo.indexnow_rotate') : $_('seo.indexnow_generate')}
								</Button>
							</div>
							{#if form.indexnow_key.trim()}
								<p class="text-xs text-muted-foreground" dir="auto">
									{$_('seo.indexnow_key_file', {
										values: { url: `${siteOrigin}/${form.indexnow_key.trim()}.txt` }
									})}
								</p>
							{/if}
						</div>
					{/if}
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
					<Button type="submit" disabled={!dirty || busy || off} data-testid="seo-discovery-save">
						{busy ? $_('seo.saving') : $_('seo.save')}
					</Button>
				</div>
			</form>
		{/if}

		<div class="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-4 text-sm">
			<h3 class="font-medium text-foreground">{$_('seo.checklist_title')}</h3>
			<div class="flex flex-col gap-1">
				<span class="text-xs text-muted-foreground">{$_('seo.checklist_sitemap_label')}</span>
				<div class="flex items-center gap-2">
					<code
						dir="ltr"
						class="min-w-0 flex-1 overflow-x-auto rounded-md bg-background px-2.5 py-1.5 font-mono text-xs whitespace-nowrap text-foreground select-all"
					>
						{sitemapUrl}
					</code>
					<Button
						type="button"
						variant="outline"
						size="icon-sm"
						aria-label={$_('seo.copy')}
						title={$_('seo.copy')}
						onclick={() => copyText(sitemapUrl)}
					>
						<CopyIcon aria-hidden="true" />
					</Button>
				</div>
			</div>
			<p class="text-xs text-muted-foreground">{$_('seo.checklist_step_google')}</p>
			<p class="text-xs text-muted-foreground">{$_('seo.checklist_step_bing')}</p>
			<p class="text-xs text-muted-foreground">{$_('seo.checklist_google_note')}</p>
			<div class="flex flex-wrap gap-2 pt-1">
				<Button
					variant="outline"
					size="sm"
					href="https://search.google.com/search-console"
					target="_blank"
					rel="noopener noreferrer"
				>
					<ExternalLinkIcon class="size-3.5" aria-hidden="true" />
					{$_('seo.open_google_sc')}
				</Button>
				<Button
					variant="outline"
					size="sm"
					href="https://www.bing.com/webmasters"
					target="_blank"
					rel="noopener noreferrer"
				>
					<ExternalLinkIcon class="size-3.5" aria-hidden="true" />
					{$_('seo.open_bing_wt')}
				</Button>
			</div>
		</div>
	</Card.Content>
</Card.Root>
