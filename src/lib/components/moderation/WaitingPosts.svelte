<!--
  A new member's own posts waiting for review (feature 8), where they would appear: its threads on
  their category's page, its replies under their thread. Only the author sees this box (dmart lets
  nobody but it and staff read its waiting folder); each item can be withdrawn. Shown only while the
  approval queue is on and the person's posts wait for review. Drawn by the category route (inside
  every layout's list heading) and the thread route (under every layout's thread view).
  Props: category (key), thread? (shortname: the thread's replies; else the category's threads).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import HourglassIcon from '@lucide/svelte/icons/hourglass';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { remove } from '$lib/dmart/client';
	import { formatRelative } from '$lib/format';
	import { cachedMyWaiting, queueSetting, trustedRole, type Waiting } from '$lib/forum/queue';
	import { getConfig } from '$lib/config';
	import { i18n } from '$lib/i18n';
	import { invalidate } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	let { category, thread = null }: { category: string; thread?: string | null } = $props();

	/** A plain member whose posts the queue holds (trusted members and staff have none waiting). */
	const held = $derived(
		!!session.user &&
			queueSetting(forum.settings).on &&
			session.role === 'member' &&
			!session.suspended &&
			!session.user.roles.includes(trustedRole(getConfig().space))
	);
	const mine = $derived(
		held && session.user ? cachedMyWaiting(session.user.shortname, category, thread) : null
	);
	const items = $derived(mine?.data ?? []);
	let busy = $state<string | null>(null);

	async function withdraw(w: Waiting): Promise<void> {
		if (busy) return;
		busy = w.shortname;
		try {
			await remove('content', w.ref.subpath, w.ref.shortname);
			invalidate(w.ref.subpath);
			toast.success($_('queue.withdrawn'));
		} catch (e) {
			toast.error($_('queue.failed'), { description: e instanceof Error ? e.message : undefined });
		} finally {
			busy = null;
		}
	}

	const excerpt = (w: Waiting) => {
		const t = w.body.replace(/\s+/g, ' ').trim();
		return t.length > 200 ? `${t.slice(0, 199)}…` : t;
	};
</script>

{#if items.length}
	<section
		class="my-4 flex flex-col gap-3 rounded-[10px] border border-dashed border-border bg-muted/40 p-4"
		aria-labelledby="waiting-title-{thread ?? category}"
		data-testid="waiting-posts"
	>
		<div class="flex flex-col gap-0.5">
			<h2
				id="waiting-title-{thread ?? category}"
				class="flex items-center gap-2 text-sm font-semibold"
			>
				<HourglassIcon class="size-4" aria-hidden="true" />
				{$_(thread ? 'queue.your_waiting_replies' : 'queue.your_waiting_threads')}
			</h2>
			<p class="text-xs text-muted-foreground">{$_('queue.waiting_hint')}</p>
		</div>
		<ul class="m-0 flex list-none flex-col gap-2 p-0">
			{#each items as w (w.shortname)}
				<li
					class="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-card p-3"
					data-testid="waiting-post"
				>
					<div class="flex min-w-0 flex-col gap-1">
						<div class="flex flex-wrap items-center gap-2">
							<Badge variant="secondary">{$_('queue.waiting_badge')}</Badge>
							{#if w.title}<span class="font-medium" dir="auto"><bdi>{w.title}</bdi></span>{/if}
							<time class="text-xs text-muted-foreground" datetime={w.createdAt.toISOString()}>
								{formatRelative(w.createdAt, i18n.locale)}
							</time>
						</div>
						<p class="text-sm break-words text-muted-foreground" dir="auto">{excerpt(w)}</p>
					</div>
					<Button
						size="sm"
						variant="ghost"
						disabled={busy !== null}
						onclick={() => withdraw(w)}
						data-testid="waiting-withdraw"
					>
						{$_('queue.withdraw')}
					</Button>
				</li>
			{/each}
		</ul>
	</section>
{/if}
