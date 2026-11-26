<!--
  A thread while it loads: placeholders for the category, title, byline and opening post. Shown by
  every layout's thread view while the thread loads (ThreadStates), and by the thread page while
  its layout loads.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Skeleton } from '$lib/components/ui/skeleton';
</script>

<div class="flex max-w-7xl flex-col gap-4" aria-busy="true" aria-label={$_('thread.loading')}>
	<Skeleton class="h-4 w-24" />
	<Skeleton class="h-9 w-3/4" />
	<Skeleton class="h-4 w-1/2" />
	<div class="mt-4 flex flex-col gap-3 border-b border-border pb-6">
		<Skeleton class="h-4 w-full" />
		<Skeleton class="h-4 w-5/6" />
		<Skeleton class="h-4 w-2/3" />
	</div>
</div>
