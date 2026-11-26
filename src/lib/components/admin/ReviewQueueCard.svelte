<!--
  The approval queue's switch (feature 8), on the admin settings page: on or off, and how many
  approved posts make a new member trusted. Turning it on or off rewrites what the member role may
  do, which dmart lets only its own administrator do: it runs through the server-admin prompt
  (ServerAdminDialog). On: every member the forum has now is trusted first (and the roles each
  suspension will give back), then the member role loses its create grants, then the setting is
  saved. Off: the member role gets them back, then the setting. Changing the number alone is a
  plain settings save. Until "Update forum" has added the queue, the card shows the update hint.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import ServerAdminDialog from './ServerAdminDialog.svelte';
	import { notifyError } from './notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { DmartOps } from '$lib/dmart/client';
	import { formatNumber } from '$lib/format';
	import { updateSettings } from '$lib/forum/admin/settingsAdmin';
	import {
		REVIEW_POSTS_MAX,
		applyQueue,
		cachedQueueState,
		queueSetting,
		type QueueSave
	} from '$lib/forum/queue';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';

	const queueState = $derived(cachedQueueState());
	const setting = $derived(queueSetting(forum.settings));
	let posts = $state<number | null>(null);
	const shown = $derived(posts ?? setting.posts);
	const postsOk = $derived(Number.isInteger(shown) && shown >= 1 && shown <= REVIEW_POSTS_MAX);
	let saving = $state(false);
	let want = $state<boolean>(false);
	let trusted = $state<number | null>(null);
	let prompt = $state<ReturnType<typeof ServerAdminDialog> | null>(null);

	/** Merges `f` into the stored features (and reloads the forum's settings in this tab). */
	const saveFeatures: QueueSave = async (f) => {
		await updateSettings((s) => ({ ...s, features: { ...s.features, ...f } }));
		await forum.load();
	};

	async function run(ops: DmartOps): Promise<void> {
		trusted = want ? 0 : null;
		try {
			await applyQueue(ops, want, shown, saveFeatures, (d) => (trusted = d));
		} finally {
			trusted = null;
			// an interrupted run is marked in the settings: show it
			await forum.load().catch(() => {});
		}
	}

	function toggle(on: boolean): void {
		if (!postsOk) return;
		want = on;
		prompt?.start();
	}

	async function savePosts(): Promise<void> {
		if (!postsOk || saving) return;
		saving = true;
		try {
			await saveFeatures({ review_posts: shown });
			posts = null;
			toast.success($_('queue.posts_saved'));
		} catch (e) {
			notifyError(e);
		} finally {
			saving = false;
		}
	}
</script>

<Card.Root data-testid="review-queue-card">
	<Card.Header>
		<Card.Title>{$_('queue.card_title')}</Card.Title>
		<Card.Description>{$_('queue.card_desc')}</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-4">
		{#if queueState.data === 'needs_update'}
			<p class="flex items-start gap-2 text-sm text-muted-foreground">
				<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
				<span>
					{$_('queue.needs_update')}
					<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
						{$_('modlog.needs_update_link')}
					</a>
				</span>
			</p>
		{:else if queueState.data === 'ready'}
			{#if setting.applying}
				<!-- a turn-on or turn-off that stopped part-way: run it again -->
				<div
					role="alert"
					class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					data-testid="review-queue-unfinished"
				>
					<span>
						{$_(setting.applying === 'on' ? 'queue.unfinished_on' : 'queue.unfinished_off')}
					</span>
					<Button size="sm" variant="outline" onclick={() => toggle(setting.applying === 'on')}>
						{$_('queue.run_again')}
					</Button>
				</div>
			{:else}
				<p class="text-sm font-medium" data-testid="review-queue-status">
					{$_(setting.on ? 'queue.card_status_on' : 'queue.card_status_off')}
				</p>
			{/if}
			<div class="grid max-w-xs gap-1.5">
				<Label for="review-posts">{$_('queue.posts_label')}</Label>
				<div class="flex items-center gap-2">
					<Input
						id="review-posts"
						type="number"
						min={1}
						max={REVIEW_POSTS_MAX}
						value={shown}
						oninput={(e) => (posts = Number((e.currentTarget as HTMLInputElement).value))}
						class="w-24"
						aria-invalid={!postsOk}
						data-testid="review-posts"
					/>
					{#if setting.on && shown !== setting.posts}
						<Button size="sm" variant="outline" disabled={!postsOk || saving} onclick={savePosts}>
							{$_('queue.save_posts')}
						</Button>
					{/if}
				</div>
				{#if !postsOk}
					<p class="text-xs text-destructive">{$_('queue.posts_invalid')}</p>
				{/if}
			</div>
			<p class="text-xs text-muted-foreground">{$_('queue.promotion_note')}</p>
			{#if setting.on}
				<p class="text-xs text-muted-foreground">{$_('queue.help_post_types')}</p>
			{/if}
			<div>
				{#if setting.applying}
					<!-- the alert above runs it again -->
				{:else if setting.on}
					<Button variant="outline" onclick={() => toggle(false)} data-testid="review-queue-off">
						{$_('queue.turn_off')}
					</Button>
				{:else}
					<Button disabled={!postsOk} onclick={() => toggle(true)} data-testid="review-queue-on">
						{$_('queue.turn_on')}
					</Button>
				{/if}
			</div>
		{/if}
	</Card.Content>
</Card.Root>

<ServerAdminDialog
	bind:this={prompt}
	title={$_(want ? 'queue.server_title_on' : 'queue.server_title_off')}
	body={$_(want ? 'queue.server_body_on' : 'queue.server_body_off')}
	selfBody={$_('queue.server_self')}
	confirmLabel={$_(want ? 'queue.turn_on' : 'queue.turn_off')}
	{run}
	ondone={() => toast.success($_(want ? 'queue.turned_on' : 'queue.turned_off'))}
>
	{#if trusted !== null}
		<p class="text-sm text-muted-foreground">
			{$_('queue.trusting', { values: { n: formatNumber(trusted, i18n.locale) } })}
		</p>
	{/if}
</ServerAdminDialog>
