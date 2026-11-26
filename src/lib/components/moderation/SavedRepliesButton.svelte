<!--
  The staff's Saved replies button (round 3, feature 10): shown to anyone who moderates somewhere
  (built-in moderators and admins, custom roles with Moderate), once "Update forum" has added
  saved replies (its marker, read only for them). It opens SavedRepliesPicker, imported on the
  first press, so members never download it; the reply picked there, its placeholders filled in
  from `values`, goes to `oninsert`, which puts it at the caret and focuses the field.
  Props: values (PlaceholderValues, or a function giving them when a reply is picked),
  oninsert(text), disabled?, compact? (true: an icon button the size of the editor toolbar's,
  label on wide screens; false: a small outline button, under a text field).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import MessageSquareQuoteIcon from '@lucide/svelte/icons/message-square-quote';
	import { Button } from '$lib/components/ui/button';
	import { cachedStaffRepliesState } from '$lib/forum/staffReplies';
	import type { PlaceholderValues } from '$lib/model/staffReplies';
	import { session } from '$lib/state/session.svelte';
	import type SavedRepliesPicker from './SavedRepliesPicker.svelte';

	interface Props {
		values: PlaceholderValues | (() => PlaceholderValues | Promise<PlaceholderValues>);
		oninsert: (text: string) => void;
		disabled?: boolean;
		compact?: boolean;
	}

	let { values, oninsert, disabled = false, compact = false }: Props = $props();

	// (two deriveds: an entry the cache makes while one derived runs is not tracked by that one)
	const readiness = $derived(session.access.moderatesAny ? cachedStaffRepliesState() : null);
	const ready = $derived(readiness?.data === 'ready');

	let Picker = $state.raw<typeof SavedRepliesPicker | null>(null);
	let open = $state(false);
	let loading = $state(false);

	async function show(): Promise<void> {
		if (loading) return;
		if (!Picker) {
			loading = true;
			try {
				Picker = (await import('./SavedRepliesPicker.svelte')).default;
			} catch (e) {
				console.warn('montada: could not load the saved replies', e);
				toast.error($_('savedreplies.load_failed'));
				return;
			} finally {
				loading = false;
			}
		}
		open = true;
	}
</script>

{#if ready}
	{#if compact}
		<button
			type="button"
			class="inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
			disabled={disabled || loading}
			aria-busy={loading || undefined}
			title={$_('savedreplies.button_hint')}
			aria-haspopup="dialog"
			onclick={show}
			data-testid="saved-replies-button"
		>
			<MessageSquareQuoteIcon class="size-4" aria-hidden="true" />
			<span class="max-sm:sr-only">{$_('savedreplies.button')}</span>
		</button>
	{:else}
		<Button
			type="button"
			variant="outline"
			size="sm"
			disabled={disabled || loading}
			aria-busy={loading || undefined}
			title={$_('savedreplies.button_hint')}
			aria-haspopup="dialog"
			onclick={show}
			data-testid="saved-replies-button"
		>
			<MessageSquareQuoteIcon aria-hidden="true" />
			{$_('savedreplies.button')}
		</Button>
	{/if}
	{#if Picker}
		<Picker bind:open {values} {oninsert} />
	{/if}
{/if}
