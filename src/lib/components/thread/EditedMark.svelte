<!--
  A post's "edited" mark (R21), as every layout's post header draws it (Default's PostItem and
  thread byline, Classic's ClassicPost); its title says when. When the post kept earlier versions
  it is a button, for everyone who can read the post, that opens their "Edit history"
  (EditHistoryDialog, mounted on its first open: a page of posts would otherwise mount a portal
  per edited post). Without any (edited before versions were kept) it stays a plain label. A
  thread that is or was a wiki (its `wiki` flag is stored) always opens it: its wiki edits' records
  hold versions its body may not keep.
  Props: post, edited (when it was last edited), dot? (a "· " before the mark).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { dateTimeFormat } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { Reply, Thread } from '$lib/model/types';
	import EditHistoryDialog from './EditHistoryDialog.svelte';

	interface Props {
		post: Thread | Reply;
		edited: Date;
		dot?: boolean;
	}

	let { post, edited, dot = false }: Props = $props();

	const date = $derived(dateTimeFormat(i18n.locale).format(edited));
	const kept = $derived(
		(post.body.revisions?.length ?? 0) > 0 ||
			(!('thread' in post) && typeof post.body.wiki === 'boolean')
	);

	let open = $state(false);
	let used = $state(false);

	function show(): void {
		used = true;
		open = true;
	}
</script>

<span title={$_('front.edited_at', { values: { date } })}>
	{#if dot}·{/if}
	{#if kept}
		<button
			type="button"
			aria-haspopup="dialog"
			aria-label={$_('post.history_open', { values: { date } })}
			onclick={show}
			class="-mx-0.5 -my-1 cursor-pointer rounded-sm px-0.5 py-1 underline decoration-dotted underline-offset-[3px] hover:text-foreground hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		>
			{$_('front.edited')}
		</button>
	{:else}
		{$_('front.edited')}
	{/if}
</span>
{#if used}
	<EditHistoryDialog {post} bind:open />
{/if}
