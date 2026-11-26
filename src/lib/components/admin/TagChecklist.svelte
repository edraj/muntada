<!--
  A checklist of the forum's custom member tags, each shown as its chip (built-ins follow roles
  and threads, so they are never offered). With no custom tag yet, a line and a link to the
  Member tags page instead. Used by the group form and the Users page's Tags dialog.
  Props: selected ($bindable tag keys, kept in settings order), disabled?, testid? (the list's
  data-testid).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import MemberTagChip from '$lib/components/forum/MemberTagChip.svelte';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { toggleTag } from '$lib/forum/admin/adminLists';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		selected: string[];
		disabled?: boolean;
		testid?: string;
	}

	let { selected = $bindable(), disabled = false, testid }: Props = $props();

	const order = $derived(forum.settings?.member_tags ?? []);
	const custom = $derived(order.filter((t) => !t.builtin));

	function setTag(key: string, on: boolean): void {
		selected = toggleTag(selected, key, on, order);
	}
</script>

{#if custom.length}
	<div class="flex flex-wrap gap-2" data-testid={testid}>
		{#each custom as t (t.key)}
			{@const on = selected.includes(t.key)}
			<label
				class={cn(
					'flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60',
					on ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/60'
				)}
			>
				<Checkbox checked={on} {disabled} onCheckedChange={(c) => setTag(t.key, c === true)} />
				<MemberTagChip tag={t} />
			</label>
		{/each}
	</div>
{:else}
	<p class="text-sm text-muted-foreground">
		{$_('membertags.group_tags_empty')}
		<a href={href('/admin/tags')} class="text-primary underline-offset-4 hover:underline">
			{$_('membertags.group_tags_create')}
		</a>
	</p>
{/if}
