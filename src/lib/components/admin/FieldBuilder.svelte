<!--
  Custom fields of a post type: add, remove and reorder fields; set key, label, type,
  required, and the options of a list (select) field.
  Props: fields ($bindable PostTypeField[]), id (unique prefix).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { FIELD_TYPES } from '$lib/forum/admin/postTypesAdmin';
	import type { FieldType, PostTypeField } from '$lib/model/types';
	import I18nTextInput from './I18nTextInput.svelte';

	interface Props {
		fields: PostTypeField[];
		id: string;
	}

	let { fields = $bindable(), id }: Props = $props();

	function add(): void {
		fields = [
			...fields,
			{ key: `field_${fields.length + 1}`, label: {}, type: 'text', required: false }
		];
	}

	function removeAt(i: number): void {
		fields = fields.filter((_f, j) => j !== i);
	}

	function move(i: number, by: -1 | 1): void {
		const j = i + by;
		if (j < 0 || j >= fields.length) return;
		const next = [...fields];
		[next[i], next[j]] = [next[j], next[i]];
		fields = next;
	}

	function setType(f: PostTypeField, t: FieldType): void {
		f.type = t;
		if (t === 'select' && !f.options?.length) f.options = [{ value: '', label: {} }];
	}

	function addOption(f: PostTypeField): void {
		f.options = [...(f.options ?? []), { value: '', label: {} }];
	}

	function removeOption(f: PostTypeField, i: number): void {
		f.options = (f.options ?? []).filter((_o, j) => j !== i);
	}

	const keyOf = (v: string) => v.toLowerCase().replace(/[\s-]+/g, '_');
</script>

<div class="flex flex-col gap-3">
	{#if fields.length === 0}
		<p class="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
			{$_('customize.fields_empty')}
		</p>
	{/if}

	{#each fields as field, i (i)}
		{@const n = i + 1}
		{@const fid = `${id}-f${i}`}
		<div class="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
			<div class="flex items-center gap-2">
				<span class="text-sm font-medium">{$_('customize.field_n', { values: { n } })}</span>
				<div class="ms-auto flex items-center gap-1">
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						disabled={i === 0}
						aria-label={$_('customize.field_move_up', { values: { n } })}
						onclick={() => move(i, -1)}
					>
						<ArrowUpIcon />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						disabled={i === fields.length - 1}
						aria-label={$_('customize.field_move_down', { values: { n } })}
						onclick={() => move(i, 1)}
					>
						<ArrowDownIcon />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						class="text-destructive"
						aria-label={$_('customize.field_remove', { values: { n } })}
						onclick={() => removeAt(i)}
					>
						<TrashIcon />
					</Button>
				</div>
			</div>

			<div class="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
				<div class="flex flex-col gap-1">
					<label for="{fid}-key" class="text-xs text-muted-foreground">
						{$_('customize.field_key')}
					</label>
					<Input
						id="{fid}-key"
						dir="ltr"
						class="font-mono"
						maxlength={64}
						autocomplete="off"
						spellcheck={false}
						value={field.key}
						oninput={(e) => (field.key = keyOf(e.currentTarget.value))}
					/>
				</div>
				<div class="flex flex-col gap-1">
					<label for="{fid}-type" class="text-xs text-muted-foreground">
						{$_('customize.field_type')}
					</label>
					<select
						id="{fid}-type"
						class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
						value={field.type}
						onchange={(e) => setType(field, e.currentTarget.value as FieldType)}
					>
						{#each FIELD_TYPES as t (t)}
							<option value={t}>{$_(`customize.type_${t}`)}</option>
						{/each}
					</select>
				</div>
				<label class="flex h-8 items-center gap-2 text-sm">
					<input type="checkbox" class="size-4 accent-primary" bind:checked={field.required} />
					{$_('customize.field_required')}
				</label>
			</div>

			<I18nTextInput
				id="{fid}-label"
				label={$_('customize.field_label')}
				bind:value={field.label}
			/>

			{#if field.type === 'select'}
				<fieldset class="flex flex-col gap-2 rounded-md bg-muted/50 p-3">
					<legend class="sr-only">{$_('customize.field_options')}</legend>
					<p class="text-xs font-medium text-muted-foreground" aria-hidden="true">
						{$_('customize.field_options')}
					</p>
					{#each field.options ?? [] as opt, j (j)}
						<div class="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[8rem_1fr_1fr_auto]">
							<Input
								dir="ltr"
								class="col-span-1 font-mono"
								maxlength={64}
								placeholder={$_('customize.option_value')}
								aria-label="{$_('customize.option_value')} {j + 1}"
								bind:value={opt.value}
							/>
							<Input
								dir="rtl"
								lang="ar"
								class="order-3 col-span-2 sm:order-none sm:col-span-1"
								placeholder="{$_('customize.option_label')} · {$_('customize.lang_ar')}"
								aria-label="{$_('customize.option_label')} {j + 1} · {$_('customize.lang_ar')}"
								value={opt.label.ar ?? ''}
								oninput={(e) => (opt.label = { ...opt.label, ar: e.currentTarget.value })}
							/>
							<Input
								dir="ltr"
								lang="en"
								class="order-4 col-span-2 sm:order-none sm:col-span-1"
								placeholder="{$_('customize.option_label')} · {$_('customize.lang_en')}"
								aria-label="{$_('customize.option_label')} {j + 1} · {$_('customize.lang_en')}"
								value={opt.label.en ?? ''}
								oninput={(e) => (opt.label = { ...opt.label, en: e.currentTarget.value })}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								class="order-2 sm:order-none"
								aria-label={$_('customize.option_remove', { values: { n: j + 1 } })}
								onclick={() => removeOption(field, j)}
							>
								<XIcon />
							</Button>
						</div>
					{/each}
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="self-start"
						onclick={() => addOption(field)}
					>
						<PlusIcon />
						{$_('customize.option_add')}
					</Button>
				</fieldset>
			{/if}
		</div>
	{/each}

	<Button type="button" variant="outline" class="self-start" onclick={add}>
		<PlusIcon />
		{$_('customize.field_add')}
	</Button>
</div>
