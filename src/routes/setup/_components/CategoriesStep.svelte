<!--
  Step 3: the starter categories, editable before install: key, names (en/ar) and access tier;
  add or remove. Props: wizard.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { isCategoryKey, toKeyInput } from '$lib/forum/admin/keys';
	import { TIER_KEYS } from '$lib/model/tiers';
	import type { Wizard } from '$lib/setup/wizard.svelte';

	let { wizard }: { wizard: Wizard } = $props();

	// first-install categories can't be private: the private tier is reached through custom roles
	const TIERS = TIER_KEYS.filter((t) => t !== 'priv');

	// the back office's key rule: a key it refuses could never be edited there (review C-I3)
	const badKey = (i: number): boolean => {
		const key = wizard.categories[i].key;
		return (
			!isCategoryKey(key) ||
			key.includes('__') ||
			wizard.categories.some((c, j) => j !== i && c.key === key)
		);
	};
</script>

<div class="flex flex-col gap-4">
	<p class="text-sm text-muted-foreground">{$_('setup.categories_intro')}</p>

	{#each wizard.categories as cat, i (cat)}
		<div
			role="group"
			aria-labelledby="cat-{i}-title"
			class="flex flex-col gap-3 rounded-xl border border-border p-4"
		>
			<div class="flex items-center justify-between gap-2">
				<h3 id="cat-{i}-title" class="text-sm font-medium">
					{$_('setup.category_number', { values: { n: String(i + 1) } })}
				</h3>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={$_('setup.category_remove', { values: { n: String(i + 1) } })}
					onclick={() => wizard.removeCategory(i)}
				>
					<TrashIcon aria-hidden="true" />
				</Button>
			</div>
			<div class="grid gap-3 sm:grid-cols-2">
				<div class="flex flex-col gap-1.5">
					<Label for="cat-{i}-name-en">{$_('setup.category_name_en')}</Label>
					<Input id="cat-{i}-name-en" bind:value={cat.name.en} lang="en" dir="ltr" maxlength={80} />
				</div>
				<div class="flex flex-col gap-1.5">
					<Label for="cat-{i}-name-ar">{$_('setup.category_name_ar')}</Label>
					<Input id="cat-{i}-name-ar" bind:value={cat.name.ar} lang="ar" dir="rtl" maxlength={80} />
				</div>
				<div class="flex flex-col gap-1.5">
					<Label for="cat-{i}-key">{$_('setup.category_key')}</Label>
					<Input
						id="cat-{i}-key"
						value={cat.key}
						oninput={(e) => (cat.key = toKeyInput(e.currentTarget.value))}
						dir="ltr"
						class="font-mono"
						autocapitalize="none"
						spellcheck={false}
						maxlength={64}
						aria-invalid={badKey(i) || undefined}
						aria-describedby="cat-key-hint"
					/>
				</div>
				<div class="flex flex-col gap-1.5">
					<Label for="cat-{i}-tier">{$_('setup.category_tier')}</Label>
					<select
						id="cat-{i}-tier"
						bind:value={cat.tier}
						class="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
					>
						{#each TIERS as t (t)}
							<option value={t}>{$_(`setup.tier_${t}`)}</option>
						{/each}
					</select>
				</div>
			</div>
		</div>
	{/each}

	<p id="cat-key-hint" class="text-xs text-muted-foreground">{$_('setup.category_key_hint')}</p>

	<div>
		<Button variant="outline" onclick={() => wizard.addCategory()}>
			<PlusIcon aria-hidden="true" />
			{$_('setup.category_add')}
		</Button>
	</div>

	<p class="min-h-5 text-sm text-destructive" aria-live="polite">
		{wizard.categoryCheck === 'ok' ? '' : $_(`setup.categories_${wizard.categoryCheck}`)}
	</p>
</div>
