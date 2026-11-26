<!--
  The categories index while it is not known yet: a few ruled placeholder rows. Shown by Default's
  CategoryTable before the settings load, and by the index pages while the layout's index loads.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
</script>

<ul class="m-0 list-none p-0" aria-busy="true" aria-label={$_('common.loading')}>
	{#each [0, 1, 2, 3] as n (n)}
		<li class="flex flex-col gap-2 border-b border-border px-4 py-3.5 md:px-8">
			<span class="block h-4 w-1/3 animate-pulse rounded bg-muted"></span>
			<span class="block h-3 w-1/2 animate-pulse rounded bg-muted"></span>
		</li>
	{/each}
</ul>
