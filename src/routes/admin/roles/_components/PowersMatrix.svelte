<!--
  The role editor's powers matrix (custom roles spec, "Powers matrix"). From 640px, a table:
  rows are the categories in tree order (sub-forums indented under their parent), each with its
  access level; columns are Read · Reply · Start threads · Moderate in ladder order, each with a
  select-all in its header. Ticking a box ticks the ones before it, unticking one unticks the
  ones after it (setPower). Below 640px each
  category is one select (None / Read / Reply / Start threads / Moderate). Every box is a
  checkbox reachable with Tab, Space toggles it, and its label is "{category}: {power}". Logical
  properties only, so in Arabic the category column sits on the right with Read nearest it.
  Props: powers ($bindable category key → power), rows (categoryFamilies' rows, flattened), id
  (unique prefix), disabled?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CornerDownRightIcon from '@lucide/svelte/icons/corner-down-right';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import LockIcon from '@lucide/svelte/icons/lock';
	import UsersIcon from '@lucide/svelte/icons/users';
	import { tierLabelKey } from '$lib/model/tiers';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { pickText } from '$lib/format';
	import type { CategoryRow } from '$lib/forum/admin/adminLists';
	import { setColumn, setPower } from '$lib/forum/admin/roleMatrix';
	import { i18n } from '$lib/i18n';
	import { POWERS, powerAtLeast } from '$lib/model/customRoles';
	import { TIERS } from '$lib/model/tiers';
	import type { Category, Power } from '$lib/model/types';
	import { cn } from '$lib/utils';

	interface Props {
		powers: Record<string, Power>;
		rows: readonly Pick<CategoryRow, 'cat' | 'depth'>[];
		id: string;
		disabled?: boolean;
	}

	let { powers = $bindable(), rows, id, disabled = false }: Props = $props();

	const TIER_ICON = { public: EyeIcon, members: UsersIcon, staff: LockIcon, roles: LockIcon };

	const keys = $derived(rows.map((r) => r.cat.key));
	const level = (key: string): Power | null => (Object.hasOwn(powers, key) ? powers[key] : null);
	const nameOf = (c: Category) => pickText(c.name, i18n.locale) || c.key;
	const powerName = (p: Power) => $_(`roles.power_${p}`);
	/** How many categories reach each column: a select-all is ticked when all do, mixed when some. */
	const reached = $derived(
		Object.fromEntries(POWERS.map((p) => [p, keys.filter((k) => powerAtLeast(level(k), p)).length]))
	);

	function setLevel(key: string, next: Power | null): void {
		const none = setPower(powers, key, 'read', false);
		powers = next ? setPower(none, key, next, true) : none;
	}
</script>

{#snippet tierChip(c: Category)}
	{@const Icon = TIER_ICON[TIERS[c.tier].read]}
	<span
		class={cn(
			'inline-flex max-w-full items-start gap-1 self-start rounded-full px-2 py-0.5 text-xs',
			c.tier === 'staff' || c.tier === 'priv'
				? 'bg-destructive/10 text-destructive'
				: 'bg-secondary text-secondary-foreground'
		)}
	>
		<Icon class="mt-0.5 size-3 shrink-0" aria-hidden="true" />
		{$_(tierLabelKey(c.tier))}
	</span>
{/snippet}

{#snippet catName(r: Pick<CategoryRow, 'cat' | 'depth'>)}
	<span class="flex min-w-0 items-center gap-1.5">
		{#if r.depth}
			<CornerDownRightIcon
				class="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100"
				aria-hidden="true"
			/>
		{/if}
		<span class="min-w-0 font-medium break-words" dir="auto">{nameOf(r.cat)}</span>
	</span>
{/snippet}

{#if rows.length === 0}
	<p class="text-sm text-muted-foreground">{$_('roles.matrix_empty')}</p>
{:else}
	<div
		class="hidden overflow-x-auto rounded-lg border border-border sm:block"
		data-testid="powers-matrix"
	>
		<table class="w-full border-collapse text-sm">
			<caption class="sr-only">{$_('roles.matrix_title')}</caption>
			<thead class="bg-muted/50">
				<tr>
					<th scope="col" class="px-3 py-2 text-start align-bottom font-medium">
						{$_('roles.column_category')}
					</th>
					{#each POWERS as p (p)}
						{@const all = reached[p] === keys.length}
						<th scope="col" class="w-24 px-2 py-2 align-bottom font-medium">
							<div class="flex flex-col items-center gap-2 text-center">
								<span class="leading-tight">{powerName(p)}</span>
								<Checkbox
									checked={all}
									indeterminate={!all && reached[p] > 0}
									{disabled}
									aria-label={$_('roles.select_all', { values: { power: powerName(p) } })}
									data-testid="powers-all-{p}"
									onCheckedChange={(on) => (powers = setColumn(powers, keys, p, on === true))}
								/>
							</div>
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each rows as r (r.cat.key)}
					{@const c = r.cat}
					<tr class="border-t border-border" data-testid="powers-row">
						<th scope="row" class="px-3 py-2 text-start align-middle font-normal">
							<div class={cn('flex min-w-0 flex-col gap-1', r.depth && 'ps-5')}>
								{@render catName(r)}
								{@render tierChip(c)}
							</div>
						</th>
						{#each POWERS as p (p)}
							<td class="px-2 py-2 align-middle">
								<div class="flex flex-col items-center gap-1">
									<Checkbox
										checked={powerAtLeast(level(c.key), p)}
										{disabled}
										aria-label={$_('roles.cell_label', {
											values: { category: nameOf(c), power: powerName(p) }
										})}
										data-testid="powers-cell-{c.key}-{p}"
										onCheckedChange={(on) => (powers = setPower(powers, c.key, p, on === true))}
									/>
								</div>
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<ul
		class="flex flex-col divide-y divide-border rounded-lg border border-border sm:hidden"
		aria-label={$_('roles.matrix_title')}
		data-testid="powers-list"
	>
		{#each rows as r (r.cat.key)}
			{@const c = r.cat}
			<li class={cn('flex flex-col gap-2 p-3', r.depth && 'ps-6')}>
				<label for="{id}-{c.key}-level" class="flex min-w-0 flex-col gap-1">
					{@render catName(r)}
					{@render tierChip(c)}
				</label>
				<select
					id="{id}-{c.key}-level"
					class="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
					{disabled}
					value={level(c.key) ?? ''}
					onchange={(e) => setLevel(c.key, (e.currentTarget.value || null) as Power | null)}
				>
					<option value="">{$_('roles.power_none')}</option>
					{#each POWERS as p (p)}
						<option value={p}>
							{powerName(p)}
						</option>
					{/each}
				</select>
			</li>
		{/each}
	</ul>
{/if}
