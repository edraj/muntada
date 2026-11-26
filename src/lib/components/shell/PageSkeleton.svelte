<!--
  A neutral page frame while the app boots (the root layout), and in the rare moment the public
  shell's layout is still loading (the front layout): a bar and a few rows, in no layout's look.
-->
<script lang="ts">
	import { Skeleton } from '$lib/components/ui/skeleton';
</script>

<div class="flex min-h-dvh flex-col" aria-busy="true">
	<div class="border-b border-border">
		<div class="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
			<Skeleton class="size-8 rounded-md" />
			<Skeleton class="h-4 w-32" />
			<Skeleton class="ms-auto hidden h-8 w-64 md:block" />
			<Skeleton class="ms-auto size-8 rounded-full md:ms-0" />
		</div>
	</div>
	<div class="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6">
		<Skeleton class="h-7 w-48" />
		{#each { length: 6 }, i (i)}
			<div class="flex items-center gap-3 rounded-lg border border-border p-4">
				<Skeleton class="size-9 shrink-0 rounded-full" />
				<div class="flex flex-1 flex-col gap-2">
					<Skeleton class="h-4 w-3/4" />
					<Skeleton class="h-3 w-1/3" />
				</div>
			</div>
		{/each}
	</div>
</div>
