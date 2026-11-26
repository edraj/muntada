<script lang="ts">
	import { _ } from 'svelte-i18n';
	import SlidersIcon from '@lucide/svelte/icons/sliders-horizontal';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { DATE_PRESET_DAYS } from '$lib/forum/searchFilters';

	/*
	 * The search form's author, date, tag and solved controls. From 768px up they sit in the form;
	 * under it they fold behind a "Filters (n)" button, n being the filters in use.
	 */
	let {
		author = $bindable(''),
		date = $bindable(''),
		tag = $bindable(''),
		status = $bindable(''),
		showStatus,
		statusDisabled,
		count
	}: {
		author: string;
		date: string;
		tag: string;
		status: string;
		/** The solved select is offered only when the forum has a Q&A post type. */
		showStatus: boolean;
		/** Solved applies to Q&A threads only: off while another post type is picked. */
		statusDisabled: boolean;
		count: number;
	} = $props();

	let open = $state(false);
	const selectClass =
		'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';
</script>

<div class="flex md:hidden">
	<Button
		type="button"
		variant="outline"
		aria-expanded={open}
		aria-controls="search-filters"
		onclick={() => (open = !open)}
	>
		<SlidersIcon aria-hidden="true" />
		{$_('front.filters_button', { values: { n: count } })}
	</Button>
</div>

<div
	id="search-filters"
	class="{open ? 'grid' : 'hidden'} gap-3 sm:grid-cols-2 md:grid md:grid-cols-4"
>
	<div class="flex flex-col gap-1.5">
		<Label for="search-author">{$_('front.filter_author')}</Label>
		<Input
			id="search-author"
			bind:value={author}
			placeholder={$_('front.filter_author_placeholder')}
			autocomplete="off"
			dir="auto"
		/>
	</div>
	<div class="flex flex-col gap-1.5">
		<Label for="search-date">{$_('front.filter_date')}</Label>
		<select id="search-date" bind:value={date} class={selectClass}>
			<option value="">{$_('front.date_any')}</option>
			{#each Object.keys(DATE_PRESET_DAYS) as d (d)}
				<option value={d}>{$_(`front.date_${d}`)}</option>
			{/each}
		</select>
	</div>
	<div class="flex flex-col gap-1.5">
		<Label for="search-tag">{$_('front.filter_tag')}</Label>
		<Input id="search-tag" bind:value={tag} autocomplete="off" dir="auto" />
	</div>
	{#if showStatus}
		<div class="flex flex-col gap-1.5">
			<Label for="search-status">{$_('front.filter_status')}</Label>
			<select id="search-status" bind:value={status} disabled={statusDisabled} class={selectClass}>
				<option value="">{$_('front.status_any')}</option>
				<option value="solved">{$_('front.status_solved')}</option>
				<option value="unsolved">{$_('front.status_unsolved')}</option>
			</select>
		</div>
	{/if}
</div>
