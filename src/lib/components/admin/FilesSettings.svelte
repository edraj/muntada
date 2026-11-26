<!--
  Settings › Features: file attachments and voice notes (model/files.ts), under the pictures'
  switch. Off until the admin turns it on; then the allowed kinds, the largest file (at most
  dmart's own upload limit, which is shown) and who may attach (all members, or trusted members
  and staff), with the fixed five per post said. Waits for "Update forum" (its marker): before it
  the switch is off and disabled, with the usual hint. Edits `files` in place (the page saves).
  Props: files ($bindable: the form's `features.files`, undefined until first turned on),
  limitMb ($bindable: dmart's upload limit once read, null when unknown).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import InfoIcon from '@lucide/svelte/icons/info';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { Switch } from '$lib/components/ui/switch';
	import { uploadLimitMb } from '$lib/dmart/client';
	import { cachedFilesState } from '$lib/forum/files';
	import {
		DEFAULT_FILES,
		FILE_KINDS,
		FILE_WHO,
		FILES_PER_POST,
		filesSettings,
		type FileKind,
		type FilesSettings
	} from '$lib/model/files';
	import { cn } from '$lib/utils';

	let {
		files = $bindable(),
		limitMb = $bindable(null)
	}: { files: FilesSettings | undefined; limitMb?: number | null } = $props();

	const uid = $props.id();
	const marker = $derived(cachedFilesState());
	const ready = $derived(marker.data === 'ready');
	const shown = $derived(filesSettings(files));
	let limitRead = $state(false);

	onMount(() => {
		uploadLimitMb().then(
			(v) => {
				limitMb = v;
				limitRead = true;
			},
			() => (limitRead = true)
		);
	});

	/** The setting to edit, made whole the first time it is touched. */
	function edit(change: (f: FilesSettings) => void): void {
		const next = files ?? { ...DEFAULT_FILES, kinds: [...DEFAULT_FILES.kinds] };
		change(next);
		files = next;
	}

	function setKind(kind: FileKind, on: boolean): void {
		edit((f) => {
			f.kinds = FILE_KINDS.filter((k) => (k === kind ? on : f.kinds.includes(k)));
		});
	}

	const radioCard =
		'flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5';
</script>

<div class="flex flex-col gap-3" data-testid="files-settings">
	<div class="flex items-start justify-between gap-4">
		<div class="flex flex-col gap-0.5">
			<label for="{uid}-on" class="text-sm font-medium">{$_('attachfiles.feature_label')}</label>
			<p class="text-xs text-muted-foreground">{$_('attachfiles.feature_hint')}</p>
		</div>
		<Switch
			id="{uid}-on"
			disabled={!ready}
			bind:checked={() => ready && shown.on, (v) => edit((f) => (f.on = v))}
		/>
	</div>
	{#if marker.data === 'needs_update'}
		<MemberTagsUpdateHint text={$_('attachfiles.needs_update')} />
	{/if}

	{#if ready && shown.on}
		<div class="flex flex-col gap-4 ps-1">
			<fieldset class="flex flex-col gap-2">
				<legend class="mb-1 text-sm font-medium">{$_('attachfiles.kinds_label')}</legend>
				<div class="grid gap-2 sm:grid-cols-2">
					{#each FILE_KINDS as kind (kind)}
						{@const on = shown.kinds.includes(kind)}
						<label
							class={cn(
								'flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-sm transition-colors',
								on ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/60'
							)}
						>
							<Checkbox
								checked={on}
								onCheckedChange={(c) => setKind(kind, c === true)}
								data-testid="files-kind-{kind}"
							/>
							{$_(`attachfiles.kind_${kind}`)}
						</label>
					{/each}
				</div>
			</fieldset>

			<div class="flex max-w-xs flex-col gap-1.5">
				<label for="{uid}-max" class="text-sm font-medium">{$_('attachfiles.max_mb')}</label>
				<Input
					id="{uid}-max"
					type="number"
					min={1}
					max={limitMb ?? undefined}
					step={1}
					bind:value={
						() => files?.max_mb ?? DEFAULT_FILES.max_mb, (v) => edit((f) => (f.max_mb = Number(v)))
					}
				/>
				{#if limitMb !== null}
					<p class="text-xs text-muted-foreground" data-testid="files-limit">
						{$_('attachfiles.max_mb_limit', { values: { max: limitMb } })}
					</p>
				{:else if limitRead}
					<p class="text-xs text-muted-foreground">{$_('attachfiles.max_mb_unknown')}</p>
				{/if}
			</div>

			<fieldset class="flex flex-col gap-2">
				<legend class="mb-1 text-sm font-medium">{$_('attachfiles.who_label')}</legend>
				<div class="grid gap-2 sm:grid-cols-2">
					{#each FILE_WHO as who (who)}
						<label class={radioCard}>
							<input
								type="radio"
								class="size-4 shrink-0 accent-primary"
								name="{uid}-who"
								value={who}
								checked={shown.who === who}
								onchange={() => edit((f) => (f.who = who))}
							/>
							{$_(`attachfiles.who_${who}`)}
						</label>
					{/each}
				</div>
			</fieldset>

			<p class="flex gap-2 rounded-lg bg-muted p-3 text-xs text-muted-foreground">
				<InfoIcon class="size-4 shrink-0" aria-hidden="true" />
				<span>{$_('attachfiles.per_post', { values: { max: FILES_PER_POST } })}</span>
			</p>
		</div>
	{/if}
</div>
