<!--
  Inputs for a post type's custom fields (text, textarea, number, select, date, url, boolean).
  Values stay raw here (strings from inputs); clean them with cleanFields() before saving.
  Props: fields, values ($bindable), errors? (field key → 'required' | 'invalid'), disabled?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Textarea } from '$lib/components/ui/textarea';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { PostTypeField } from '$lib/model/types';

	interface Props {
		fields: PostTypeField[];
		values?: Record<string, unknown>;
		errors?: Record<string, string>;
		disabled?: boolean;
	}

	let { fields, values = $bindable({}), errors = {}, disabled = false }: Props = $props();

	const uid = $props.id();
	const idOf = (f: PostTypeField) => `${uid}-${f.key}`;
	const labelOf = (f: PostTypeField) => pickText(f.label, i18n.locale) || f.key;
	const text = (f: PostTypeField) => {
		const v = values[f.key];
		return v === undefined || v === null ? '' : String(v);
	};

	function set(f: PostTypeField, v: unknown): void {
		values = { ...values, [f.key]: v };
	}

	const selectClass =
		'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30';
</script>

{#if fields.length}
	<fieldset class="grid gap-4 sm:grid-cols-2" {disabled}>
		<legend class="sr-only">{$_('post.custom_fields')}</legend>
		{#each fields as f (f.key)}
			{@const err = errors[f.key]}
			<div class="flex flex-col gap-1.5" class:sm:col-span-2={f.type === 'textarea'}>
				{#if f.type === 'boolean'}
					<div class="flex items-center gap-2 pt-1">
						<Checkbox
							id={idOf(f)}
							checked={values[f.key] === true}
							onCheckedChange={(c) => set(f, c === true)}
							aria-invalid={err ? true : undefined}
						/>
						<Label for={idOf(f)}>{labelOf(f)}</Label>
					</div>
				{:else}
					<Label for={idOf(f)}>
						{labelOf(f)}
						{#if f.required}<span class="text-destructive" aria-hidden="true">*</span>{/if}
					</Label>
					{#if f.type === 'textarea'}
						<Textarea
							id={idOf(f)}
							value={text(f)}
							oninput={(e) => set(f, e.currentTarget.value)}
							required={f.required}
							aria-invalid={err ? true : undefined}
							dir="auto"
						/>
					{:else if f.type === 'select'}
						<select
							id={idOf(f)}
							class={selectClass}
							value={text(f)}
							onchange={(e) => set(f, e.currentTarget.value)}
							required={f.required}
							aria-invalid={err ? true : undefined}
						>
							<option value="">{$_('post.field_choose')}</option>
							{#each f.options ?? [] as o (o.value)}
								<option value={o.value}>{pickText(o.label, i18n.locale) || o.value}</option>
							{/each}
						</select>
					{:else}
						<Input
							id={idOf(f)}
							type={f.type === 'number'
								? 'number'
								: f.type === 'date'
									? 'date'
									: f.type === 'url'
										? 'url'
										: 'text'}
							inputmode={f.type === 'number' ? 'decimal' : undefined}
							step={f.type === 'number' ? 'any' : undefined}
							placeholder={f.type === 'url' ? 'https://' : undefined}
							value={text(f)}
							oninput={(e) => set(f, e.currentTarget.value)}
							required={f.required}
							aria-invalid={err ? true : undefined}
							dir={f.type === 'url' || f.type === 'number' ? 'ltr' : 'auto'}
						/>
					{/if}
				{/if}
				{#if err}
					<p class="text-xs text-destructive">
						{$_(err === 'required' ? 'post.field_required' : 'post.field_invalid')}
					</p>
				{/if}
			</div>
		{/each}
	</fieldset>
{/if}
