<!--
  One line saying that member tags and groups need "Update forum" by a dmart global
  administrator, with a link to the setup page (ruling R16; widened by the final review to the
  Member tags and Groups pages). Shown on the Users, Member tags and Groups pages of a forum not
  updated yet, where those pages also turn off what can't work before the update; the Roles pages
  show it too, with their own `text`.
  Props: text? (translated; member tags' line by default).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import { href } from '$lib/nav';

	let { text }: { text?: string } = $props();
</script>

<p
	class="flex items-start gap-2 text-sm text-muted-foreground"
	data-testid="member-tags-needs-update"
>
	<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
	<span>
		{text ?? $_('membertags.needs_update')}
		<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
			{$_('membertags.needs_update_link')}
		</a>
	</span>
</p>
