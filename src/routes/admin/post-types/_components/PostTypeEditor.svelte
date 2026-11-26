<!--
  A post type's form on a page of its own: /admin/post-types/new (`original` null) and
  /admin/post-types/<key>. A back link to the list page it was opened from (`from`), the title
  (with Delete for an existing post type), and the form: key, label, icon, Q&A, custom fields.
  A save that tightens the rules for existing threads asks first (review C-I2). Saving goes back
  to the list, on the page that shows the post type; Cancel goes back to where the admin came
  from. Leaving with unsaved edits asks first.
  Props: original (the post type as stored when the page opened, null when creating), from
  (the list page it was opened from).
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import FieldBuilder from '$lib/components/admin/FieldBuilder.svelte';
	import I18nTextInput from '$lib/components/admin/I18nTextInput.svelte';
	import IconPicker from '$lib/components/admin/IconPicker.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Switch } from '$lib/components/ui/switch';
	import { pickText } from '$lib/format';
	import {
		blankPostType,
		listBase,
		listPath,
		localName,
		postTypePage
	} from '$lib/forum/admin/adminLists';
	import { formText, leaveReason } from '$lib/forum/admin/formState';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import {
		countThreadsOfType,
		savePostType,
		tighteningChanges,
		validatePostType,
		type Tightening
	} from '$lib/forum/admin/postTypesAdmin';
	import { i18n } from '$lib/i18n';
	import type { PostType } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import DeletePostTypeDialog from './DeletePostTypeDialog.svelte';

	interface Props {
		original: PostType | null;
		from: number;
	}

	let { original, from }: Props = $props();

	interface Editing {
		draft: PostType;
		original: PostType | null;
	}

	/** The page edits the post type as it was when the page opened; later reloads leave it be. */
	let editing = $state<Editing>(
		untrack(() =>
			original
				? { draft: structuredClone($state.snapshot(original)) as PostType, original }
				: { draft: blankPostType(), original: null }
		)
	);
	/** The form as the page opened it: edits are what differ from it. */
	const baseline = untrack(() => formText(editing.draft));
	let errors = $state<string[]>([]);
	let tried = $state(false);
	let busy = $state(false);
	/** True while the delete dialog deletes. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeletePostTypeDialog> | null>(null);
	/** A save that tightens the rules for existing threads waits for this confirm (review C-I2). */
	let tighten = $state<{ draft: PostType; count: number; changes: Tightening[] } | null>(null);
	let tightenOpen = $state(false);
	/** Saved or deleted: the page is on its way back to the list and leaves without asking. */
	let done = $state(false);
	/** Still shown: a save that ends after the admin left does not take them back to the list. */
	let alive = true;
	onDestroy(() => (alive = false));

	const dirty = $derived(formText(editing.draft) !== baseline);
	guardLeave(
		'post-type-form',
		() => leaveReason({ dirty, moving: false, done }),
		() => confirm($_('customize.leave_unsaved'))
	);

	const id = $derived(`pt-${editing.original?.key ?? 'new'}`);
	const types = $derived(forum.settings?.post_types ?? []);
	/** Every other post type (all of them while creating). */
	const otherTypes = $derived(
		editing.original ? types.filter((p) => p.key !== editing.original?.key) : types
	);
	const labelOf = (p: PostType) => localName(p.label, p.key, i18n.locale);
	const keyOf = (v: string) => v.toLowerCase().replace(/[\s-]+/g, '_');

	$effect(() => {
		if (tried) errors = validatePostType(editing.draft, otherTypes);
	});

	/** Cancel steps back in history when the admin came from the list, so it keeps its scroll. */
	let cameFromList = false;
	afterNavigate(({ from: prev }) => {
		cameFromList = !!prev && prev.url.pathname.replace(/\/+$/, '') === href(listBase('post-types'));
	});

	function cancel(): void {
		if (cameFromList) history.back();
		else void goto(href(listPath('post-types', from)), { replaceState: true });
	}

	/** Back to the list once saved: on the page that shows the post type, scrolled to it. */
	function finish(key: string): void {
		done = true;
		if (!alive) return;
		const page = postTypePage(forum.settings?.post_types ?? [], key);
		void goto(href(listPath('post-types', page, key)), { replaceState: true });
	}

	function deleted(): void {
		done = true;
		if (alive) void goto(href(listPath('post-types', from)), { replaceState: true });
	}

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		tried = true;
		const draft = $state.snapshot(editing.draft) as PostType;
		const create = !editing.original;
		errors = validatePostType(draft, otherTypes);
		if (errors.length) return;
		if (!create) {
			// compare with the stored definition, which may be newer than the form's
			const before = types.find((p) => p.key === draft.key) ?? editing.original!;
			const changes = tighteningChanges(before, draft);
			if (changes.length) {
				busy = true;
				let count: number;
				try {
					count = await countThreadsOfType(draft.key);
				} catch (err) {
					notifyError(err);
					return;
				} finally {
					busy = false;
				}
				if (count > 0) {
					tighten = { draft, count, changes };
					tightenOpen = true;
					return;
				}
			}
		}
		await write(draft, create);
	}

	function confirmTighten(): void {
		const t = tighten;
		tightenOpen = false;
		if (t) void write(t.draft, false);
	}

	/** The field labels of one kind of tightening, for the confirm. */
	function tightened(kind: Tightening['kind']): string {
		const t = tighten;
		if (!t) return '';
		return t.changes
			.filter((c) => c.kind === kind)
			.map((c) => {
				const f = t.draft.fields.find((x) => x.key === c.field);
				return (f && pickText(f.label, i18n.locale)) || c.field;
			})
			.join(', ');
	}

	async function write(draft: PostType, create: boolean): Promise<void> {
		busy = true;
		try {
			await savePostType(draft, { create });
			await forum.load();
			toast.success($_('customize.post_type_saved'));
			finish(draft.key);
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
	<header class="flex flex-col gap-2">
		<a
			href={href(listPath('post-types', from))}
			class="-ms-2 inline-flex min-h-9 items-center gap-2 self-start rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('customize.back_to_post_types')}
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<h1 class="min-w-0 flex-1 text-xl font-semibold">
				{editing.original
					? $_('customize.post_type_edit', { values: { name: labelOf(editing.original) } })
					: $_('customize.post_type_new')}
			</h1>
			{#if editing.original}
				{@const stored = editing.original}
				<Button
					variant="ghost"
					class="text-destructive hover:text-destructive"
					disabled={busy || deleting}
					onclick={() => deleteDialog?.ask(stored)}
				>
					<TrashIcon aria-hidden="true" />
					{$_('customize.delete')}
				</Button>
			{/if}
		</div>
	</header>

	<Card.Root>
		<Card.Content>
			<form class="flex flex-col gap-5" onsubmit={save} novalidate>
				{#if errors.length}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<ul class="list-inside list-disc space-y-1">
							{#each errors as err (err)}<li>{$_(err)}</li>{/each}
						</ul>
					</div>
				{/if}

				<div class="flex flex-col gap-1.5">
					<label for="{id}-key" class="text-sm font-medium">{$_('customize.field_key')}</label>
					<Input
						id="{id}-key"
						dir="ltr"
						class="font-mono"
						maxlength={40}
						autocomplete="off"
						spellcheck={false}
						disabled={!!editing.original}
						aria-invalid={errors.some(
							(e) => e === 'customize.err_key_format' || e === 'customize.err_key_taken'
						) || undefined}
						value={editing.draft.key}
						oninput={(e) => (editing.draft.key = keyOf(e.currentTarget.value))}
					/>
				</div>

				<I18nTextInput
					id="{id}-label"
					label={$_('customize.post_type_label')}
					invalid={errors.includes('customize.err_label_required')}
					bind:value={editing.draft.label}
				/>

				<IconPicker
					name="{id}-icon"
					legend={$_('customize.field_icon')}
					bind:value={editing.draft.icon}
				/>

				<div class="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
					<div class="flex flex-col gap-0.5">
						<label for="{id}-qa" class="text-sm font-medium">{$_('customize.post_type_qa')}</label>
						<p class="text-xs text-muted-foreground">{$_('customize.post_type_qa_hint')}</p>
					</div>
					<Switch id="{id}-qa" bind:checked={editing.draft.qa} />
				</div>

				<div class="flex flex-col gap-2">
					<div class="flex flex-col gap-0.5">
						<h2 class="text-sm font-medium">{$_('customize.post_type_fields')}</h2>
						<p class="text-xs text-muted-foreground">{$_('customize.post_type_fields_hint')}</p>
					</div>
					<FieldBuilder {id} bind:fields={editing.draft.fields} />
				</div>

				<p class="flex gap-2 rounded-lg bg-muted p-3 text-xs text-muted-foreground">
					<InfoIcon class="size-4 shrink-0" aria-hidden="true" />
					{$_('customize.post_type_schema_note')}
				</p>

				<div class="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
					<Button type="button" variant="ghost" onclick={cancel} disabled={busy}>
						{$_('customize.cancel')}
					</Button>
					<Button type="submit" disabled={busy}>
						{busy
							? $_('customize.saving')
							: editing.original
								? $_('customize.save')
								: $_('customize.create')}
					</Button>
				</div>
			</form>
		</Card.Content>
	</Card.Root>
</div>

<Dialog.Root bind:open={tightenOpen}>
	<Dialog.Content showCloseButton={false} class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>
				{$_('customize.post_type_tighten_title', { values: { count: tighten?.count ?? 0 } })}
			</Dialog.Title>
			<Dialog.Description>{$_('customize.post_type_tighten_body')}</Dialog.Description>
		</Dialog.Header>
		<ul class="list-inside list-disc space-y-1 text-sm">
			{#each ['required', 'type', 'options'] as const as kind (kind)}
				{#if tightened(kind)}
					<li>
						{$_(`customize.post_type_tighten_${kind}`, { values: { fields: tightened(kind) } })}
					</li>
				{/if}
			{/each}
		</ul>
		<Dialog.Footer>
			<Button variant="ghost" disabled={busy} onclick={() => (tightenOpen = false)}>
				{$_('customize.cancel')}
			</Button>
			<Button disabled={busy} onclick={confirmTighten}>
				{$_('customize.post_type_tighten_confirm')}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<DeletePostTypeDialog bind:this={deleteDialog} bind:busy={deleting} ondeleted={deleted} />
