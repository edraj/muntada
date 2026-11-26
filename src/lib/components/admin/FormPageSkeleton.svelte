<!--
  What a back-office form page (a new or edited category or post type) shows while the forum
  data loads: its back link, title and form as placeholders.
-->
<script lang="ts">
	import { Skeleton } from '$lib/components/ui/skeleton';
</script>

<div class="flex max-w-3xl flex-col gap-6" aria-busy="true" data-testid="form-page-skeleton">
	<div class="flex flex-col gap-3">
		<Skeleton class="h-5 w-40" />
		<Skeleton class="h-7 w-56" />
	</div>
	<Skeleton class="h-96 w-full rounded-xl" />
</div>
