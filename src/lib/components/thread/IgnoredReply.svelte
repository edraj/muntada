<!--
  A reply from a member the reader ignores, folded to one line in place (quick wins §3): "Reply
  from someone you ignore · Show". The post stays in the list (read marks and side conversations
  follow the order), only its content is held back until Show. Default's PostItem and Classic's
  ClassicPost draw it in place of the post. Props: onshow, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import { cn } from '$lib/utils';

	interface Props {
		onshow: () => void;
		class?: string;
	}

	let { onshow, class: className }: Props = $props();
</script>

<p
	class={cn('flex flex-wrap items-center gap-x-1.5 text-[13.5px] text-muted-foreground', className)}
	data-testid="ignored-reply"
>
	<EyeOffIcon class="size-4 shrink-0" aria-hidden="true" />
	<span>{$_('mutes.folded_reply')}</span>
	<span aria-hidden="true">·</span>
	<button
		type="button"
		class="-my-2 min-h-9 rounded-sm px-1 font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
		onclick={onshow}
	>
		{$_('mutes.show')}
	</button>
</p>
