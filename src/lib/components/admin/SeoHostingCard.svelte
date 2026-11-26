<!--
  Admin › Settings › Hosting config generator: renders ready-to-copy configurations for
  Docker Compose (montada-serve, recommended), nginx, Caddy, Apache, Cloudflare Pages, Vercel,
  and Netlify — pre-filled with this forum's exact public URL, DMART URL, and space.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import ServerIcon from '@lucide/svelte/icons/server';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { getConfig } from '$lib/config';
	import { canonicalOrigin } from '$lib/model/seo';
	import { HOSTING_TARGETS, renderHostingConfig, type HostingTarget } from '$lib/seo/templates';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	let target = $state<HostingTarget>('docker');

	const cfg = $derived.by(() => {
		const fallbackOrigin =
			typeof location !== 'undefined' ? location.origin : 'https://forum.example.com';
		const origin = canonicalOrigin(forum.settings?.seo, fallbackOrigin);
		let space = 'montada';
		let publicDmartUrl = '/api';
		let dmartUrl = 'http://127.0.0.1:8383';
		try {
			const c = getConfig();
			space = c.space;
			publicDmartUrl = c.dmartUrl;
			dmartUrl = /^https?:\/\//i.test(c.dmartUrl) ? c.dmartUrl : 'http://127.0.0.1:8383';
		} catch {
			// fallback values above
		}
		return renderHostingConfig(target, { origin, dmartUrl, publicDmartUrl, space });
	});

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(cfg.content);
			toast.success($_('seo.copied'));
		} catch {
			toast.error($_('seo.copy_failed'));
		}
	}
</script>

<Card.Root data-testid="seo-hosting-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<ServerIcon class="size-4" aria-hidden="true" />
			{$_('seo.hosting_title')}
		</Card.Title>
		<Card.Description>{$_('seo.hosting_desc')}</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-4">
		<div class="flex flex-wrap gap-1.5" role="tablist" aria-label={$_('seo.hosting_title')}>
			{#each HOSTING_TARGETS as t (t)}
				<button
					type="button"
					role="tab"
					aria-selected={target === t}
					onclick={() => (target = t)}
					class={cn(
						'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
						target === t
							? 'border-primary bg-primary/10 text-foreground'
							: 'border-border bg-background text-muted-foreground hover:bg-muted'
					)}
					data-testid="seo-host-{t}"
				>
					{$_(`seo.target_${t}`)}
				</button>
			{/each}
		</div>

		<div class="flex flex-col gap-2">
			<div class="flex items-center justify-between gap-2">
				<code dir="ltr" class="font-mono text-xs text-muted-foreground">{cfg.filename}</code>
				<Button type="button" variant="outline" size="sm" onclick={copy}>
					<CopyIcon class="size-3.5" aria-hidden="true" />
					{$_('seo.copy')}
				</Button>
			</div>
			<pre
				dir="ltr"
				class="max-h-96 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs text-foreground"
				data-testid="seo-hosting-output">{cfg.content}</pre>
		</div>
	</Card.Content>
</Card.Root>
