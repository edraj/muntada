<!--
  The note a box shows while its text came back from a saved draft (src/lib/state/drafts.ts):
  "Restored from your unsent draft." and a Discard draft button.
  Props: ondiscard, disabled?, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { cn } from '$lib/utils';

	interface Props {
		ondiscard: () => void;
		disabled?: boolean;
		class?: string;
	}

	let { ondiscard, disabled = false, class: className }: Props = $props();
</script>

<p
	class={cn('flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground', className)}
	data-testid="draft-note"
>
	<span role="status">{$_('post.draft_restored')}</span>
	<Button variant="link" size="xs" class="h-auto px-0" onclick={ondiscard} {disabled}>
		{$_('post.draft_discard')}
	</Button>
</p>
