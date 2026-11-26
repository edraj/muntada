<!--
  The Classic layout's sections: the names that group top-level categories on its index. Add
  (a name in English and Arabic), Rename, move with the arrows or by dragging, and Delete (which first asks, and
  clears the section from the categories naming it). Every change is saved on its own, from
  the stored settings, then the forum data is read again.
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import CheckIcon from '@lucide/svelte/icons/check';
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import XIcon from '@lucide/svelte/icons/x';
	import { DragReorder } from '$lib/components/admin/dragReorder.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { refocusReorder } from '$lib/components/admin/reorderFocus';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { cn } from '$lib/utils';
	import { formatNumber } from '$lib/format';
	import { localName, placeBefore } from '$lib/forum/admin/adminLists';
	import {
		addSection,
		deleteSection,
		moveSection,
		renameSection,
		reorderSections
	} from '$lib/forum/admin/sectionsAdmin';
	import { hasText } from '$lib/forum/admin/settingsAdmin';
	import { i18n } from '$lib/i18n';
	import type { I18nText, Section } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';

	const sections = $derived(forum.settings?.sections ?? []);
	const rowId = (key: string) => `section-${key}`;
	const nameOf = (s: Section) => localName(s.name, s.key, i18n.locale);
	/** How many categories name this section. */
	const used = (key: string) => forum.categories.filter((c) => c.section === key).length;

	let busy = $state(false);
	const drag = new DragReorder();
	let alive = true;
	onDestroy(() => (alive = false));

	let newEn = $state('');
	let newAr = $state('');
	/** The section being renamed, and its two names while typing. */
	let editing = $state<string | null>(null);
	let editEn = $state('');
	let editAr = $state('');
	/** No drag while a save runs or a name is being typed (a drag would take the text). */
	const locked = $derived(busy || editing !== null);
	let removing = $state<Section | null>(null);
	let confirmOpen = $state(false);

	const draft = (en: string, ar: string): I18nText => {
		const name: I18nText = {};
		if (en.trim()) name.en = en.trim();
		if (ar.trim()) name.ar = ar.trim();
		return name;
	};

	/** Runs one write, then reads the forum again; errors are toasted. Returns whether it worked. */
	async function run(write: () => Promise<void>, done?: string): Promise<boolean> {
		if (busy) return false;
		busy = true;
		try {
			await write();
			await forum.load();
			if (done) toast.success($_(done));
			return true;
		} catch (e) {
			notifyError(e);
			await forum.load().catch(() => {});
			return false;
		} finally {
			if (alive) busy = false;
		}
	}

	async function add(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const name = draft(newEn, newAr);
		if (!hasText(name)) return notifyError(new Error('customize.err_name_required'));
		if (await run(async () => void (await addSection(name)), 'customize.section_saved')) {
			newEn = '';
			newAr = '';
		}
	}

	function startEdit(s: Section): void {
		editing = s.key;
		editEn = s.name.en ?? '';
		editAr = s.name.ar ?? '';
		void focusId('section-edit-en');
	}

	/** Focuses an element once the DOM has caught up with the state. */
	async function focusId(id: string): Promise<void> {
		await tick();
		document.getElementById(id)?.focus();
	}

	async function saveEdit(e: SubmitEvent, key: string): Promise<void> {
		e.preventDefault();
		const name = draft(editEn, editAr);
		if (!hasText(name)) return notifyError(new Error('customize.err_name_required'));
		if (await run(() => renameSection(key, name), 'customize.section_saved')) {
			editing = null;
			await tick();
			document.querySelector<HTMLElement>(`#${rowId(key)} [data-edit]`)?.focus();
		}
	}

	async function move(key: string, dir: -1 | 1): Promise<void> {
		const next = moveSection(sections, key, dir);
		if (next.every((s, i) => s.key === sections[i].key)) return;
		if (await run(() => reorderSections(next), 'customize.order_saved'))
			await refocusReorder(rowId(key), dir === -1 ? 'up' : 'down');
	}

	/** Dropped on a row: the dragged section goes before the one the drop chose. */
	async function onDrop(e: DragEvent, key: string): Promise<void> {
		const r = drag.drop(
			e,
			key,
			sections.map((s) => s.key)
		);
		if (!r) return;
		const next = placeBefore(sections, (s) => s.key, r.moved, r.before);
		await run(() => reorderSections(next), 'customize.order_saved');
	}

	function ask(s: Section): void {
		removing = s;
		confirmOpen = true;
	}

	async function confirmDelete(): Promise<void> {
		const target = removing;
		if (!target) return;
		// the categories as stored now, so one named elsewhere meanwhile is cleared too
		const ok = await run(async () => {
			await forum.load();
			await deleteSection(target.key, forum.categories);
		}, 'customize.section_saved');
		if (!ok) return; // stays open: the error is toasted and the admin can retry
		confirmOpen = false;
		await focusId('section-add-en');
	}
</script>

<section class="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-3">
	<header class="flex flex-col gap-1">
		<h2 class="text-base font-semibold">{$_('customize.sections_title')}</h2>
		<p class="text-sm text-muted-foreground">{$_('customize.sections_hint')}</p>
	</header>

	{#if sections.length === 0}
		<p class="text-sm text-muted-foreground">{$_('customize.sections_empty')}</p>
	{:else}
		<ul class="flex flex-col gap-2" aria-label={$_('customize.sections_title')}>
			{#each sections as s, i (s.key)}
				<li
					id={rowId(s.key)}
					class={cn(
						'flex flex-wrap items-center gap-2 rounded-md border border-border p-2',
						drag.dragKey === s.key && 'opacity-50',
						drag.dropAt?.key === s.key && !drag.dropAt.after && 'border-t-2 border-t-primary',
						drag.dropAt?.key === s.key && drag.dropAt.after && 'border-b-2 border-b-primary'
					)}
					draggable={!locked}
					ondragstart={(e) => drag.start(e, s.key, locked)}
					ondragover={(e) => drag.over(e, s.key, true)}
					ondragleave={() => drag.leave(s.key)}
					ondrop={(e) => onDrop(e, s.key)}
					ondragend={() => drag.end()}
				>
					<span
						class="flex cursor-grab items-center text-muted-foreground active:cursor-grabbing"
						title={$_('customize.drag_handle', { values: { name: nameOf(s) } })}
					>
						<GripVerticalIcon class="size-4" aria-hidden="true" />
					</span>
					{#if editing === s.key}
						<form
							class="flex min-w-0 flex-1 flex-wrap items-center gap-2"
							onsubmit={(e) => saveEdit(e, s.key)}
						>
							<Input
								id="section-edit-en"
								class="min-w-32 flex-1"
								dir="ltr"
								bind:value={editEn}
								aria-label={$_('customize.section_name_en')}
								placeholder={$_('customize.section_name_en')}
							/>
							<Input
								class="min-w-32 flex-1"
								dir="rtl"
								bind:value={editAr}
								aria-label={$_('customize.section_name_ar')}
								placeholder={$_('customize.section_name_ar')}
							/>
							<Button
								type="submit"
								size="icon-sm"
								disabled={busy}
								aria-label={$_('customize.section_save')}
							>
								<CheckIcon />
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								aria-label={$_('customize.cancel')}
								onclick={() => (editing = null)}
							>
								<XIcon />
							</Button>
						</form>
					{:else}
						<div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
							<span class="truncate font-medium" dir="auto">{nameOf(s)}</span>
							{#if s.name.en}<span class="text-sm text-muted-foreground" dir="ltr">{s.name.en}</span
								>{/if}
							{#if s.name.ar}<span class="text-sm text-muted-foreground" dir="rtl">{s.name.ar}</span
								>{/if}
						</div>
						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={busy || i === 0}
								aria-label={$_('customize.move_up', { values: { name: nameOf(s) } })}
								data-reorder="up"
								onclick={() => move(s.key, -1)}
							>
								<ArrowUpIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={busy || i === sections.length - 1}
								aria-label={$_('customize.move_down', { values: { name: nameOf(s) } })}
								data-reorder="down"
								onclick={() => move(s.key, 1)}
							>
								<ArrowDownIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={busy}
								aria-label={$_('customize.section_rename') + ': ' + nameOf(s)}
								data-edit
								onclick={() => startEdit(s)}
							>
								<PencilIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								class="text-destructive"
								disabled={busy}
								aria-label={$_('customize.section_delete') + ': ' + nameOf(s)}
								onclick={() => ask(s)}
							>
								<TrashIcon />
							</Button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	<form class="flex flex-wrap items-center gap-2" onsubmit={add}>
		<Input
			id="section-add-en"
			class="min-w-32 flex-1"
			dir="ltr"
			bind:value={newEn}
			aria-label={$_('customize.section_name_en')}
			placeholder={$_('customize.section_name_en')}
		/>
		<Input
			class="min-w-32 flex-1"
			dir="rtl"
			bind:value={newAr}
			aria-label={$_('customize.section_name_ar')}
			placeholder={$_('customize.section_name_ar')}
		/>
		<Button type="submit" disabled={busy || !forum.settings}>
			<PlusIcon aria-hidden="true" />
			{$_('customize.section_add')}
		</Button>
	</form>
</section>

<Dialog.Root bind:open={confirmOpen}>
	<Dialog.Content showCloseButton={false} class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>
				{$_('customize.section_delete')}{removing ? `: ${nameOf(removing)}` : ''}
			</Dialog.Title>
			<Dialog.Description>
				{@const count = removing ? used(removing.key) : 0}
				{$_('customize.section_delete_confirm', {
					values: { count, n: formatNumber(count, i18n.locale) }
				})}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="ghost" disabled={busy} onclick={() => (confirmOpen = false)}>
				{$_('customize.cancel')}
			</Button>
			<Button variant="destructive" disabled={busy} onclick={confirmDelete}>
				{$_('customize.delete')}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
