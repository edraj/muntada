<!--
  Report a post to the moderators: a reason (spam, abuse, off topic, other) and an optional note.
  Props: post (thread or reply), open ($bindable).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import { Textarea } from '$lib/components/ui/textarea';
	import {
		MAX_REPORT_NOTE,
		REPORT_REASONS,
		reportPost,
		type ReportReason
	} from '$lib/forum/reports';
	import type { Reply, Thread } from '$lib/model/types';

	interface Props {
		post: Thread | Reply;
		open?: boolean;
	}

	let { post, open = $bindable(false) }: Props = $props();

	const uid = $props.id();
	let reason = $state<ReportReason | ''>('');
	let note = $state('');
	let busy = $state(false);
	let missing = $state(false);

	$effect(() => {
		if (!open) {
			reason = '';
			note = '';
			missing = false;
		}
	});

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!reason) {
			missing = true;
			return;
		}
		busy = true;
		try {
			await reportPost(post, reason, note);
			toast.success($_('post.report_sent'));
			open = false;
		} catch (err) {
			toast.error($_('post.report_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<form class="flex flex-col gap-4" onsubmit={submit}>
			<Dialog.Header>
				<Dialog.Title>{$_('post.report_title')}</Dialog.Title>
				<Dialog.Description>{$_('post.report_description')}</Dialog.Description>
			</Dialog.Header>

			<fieldset
				class="flex flex-col gap-2"
				aria-describedby={missing ? `${uid}-missing` : undefined}
			>
				<legend class="mb-1 text-sm font-medium">{$_('post.report_reason')}</legend>
				{#each REPORT_REASONS as r (r)}
					<label
						class="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent"
					>
						<input
							type="radio"
							name="{uid}-reason"
							value={r}
							bind:group={reason}
							class="size-4 accent-primary"
						/>
						{$_(`post.reason_${r}`)}
					</label>
				{/each}
				{#if missing && !reason}
					<p id="{uid}-missing" class="text-xs text-destructive">
						{$_('post.report_reason_required')}
					</p>
				{/if}
			</fieldset>

			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-note">{$_('post.report_note')}</Label>
				<Textarea
					id="{uid}-note"
					bind:value={note}
					maxlength={MAX_REPORT_NOTE}
					rows={3}
					dir="auto"
				/>
			</div>

			<Dialog.Footer>
				<Button variant="outline" onclick={() => (open = false)} disabled={busy}>
					{$_('common.cancel')}
				</Button>
				<Button type="submit" disabled={busy}>{$_('post.report_submit')}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
