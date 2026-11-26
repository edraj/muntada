<!--
  The category page's Roles section (members-reply levels spec, "Read-only Roles list on the
  category page"): the custom roles whose definition gives this category a level, strongest first
  (categoryRoleRows). Each row is the role's name, a link to its own page (/admin/roles/<key>, the
  one place a role's powers change), that level in words, and the Roles page's "Not applied" when
  the server doesn't allow it yet. Nothing here is edited. A category not saved yet says to save
  it first; an empty list says so (on the private level: only admins read it) and links to the
  Roles page. A collapsible section, open by default when the access level is the private one.
  Logical properties only.
  Props: roles (the custom roles; retired ones are left out), category (the category's key, ''
  while it is new), tier (the access level picked).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import CircleDashedIcon from '@lucide/svelte/icons/circle-dashed';
	import { pickText } from '$lib/format';
	import { editPath, listBase } from '$lib/forum/admin/adminLists';
	import { categoryRoleRows } from '$lib/forum/admin/roleMatrix';
	import { i18n } from '$lib/i18n';
	import type { CustomRole, TierKey } from '$lib/model/types';
	import { href } from '$lib/nav';

	interface Props {
		roles: readonly CustomRole[];
		category: string;
		tier: TierKey;
	}

	let { roles, category, tier }: Props = $props();

	/** Open by default for the private tier; picking it opens the section. */
	let open = $state(false);
	let wasPrivate = false;
	$effect.pre(() => {
		const priv = tier === 'priv';
		if (priv && !wasPrivate) open = true;
		wasPrivate = priv;
	});

	const rows = $derived(categoryRoleRows(roles, category));
</script>

<details class="group rounded-lg border border-border" bind:open data-testid="category-roles">
	<summary
		class="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden"
	>
		{$_('customize.roles_section_title')}
		<ChevronDownIcon
			class="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
			aria-hidden="true"
		/>
	</summary>

	<div class="flex flex-col gap-3 border-t border-border p-3">
		{#if !category}
			<p class="text-sm text-muted-foreground">{$_('customize.roles_section_unsaved')}</p>
		{:else if rows.length === 0}
			<p class="text-sm text-muted-foreground">
				{$_(
					tier === 'priv' ? 'customize.roles_section_none_private' : 'customize.roles_section_none'
				)}
				<a class="text-primary underline-offset-4 hover:underline" href={href(listBase('roles'))}>
					{$_('customize.roles_section_edit')}
				</a>
			</p>
		{:else}
			<p class="text-xs text-muted-foreground">{$_('customize.roles_section_hint')}</p>
			<ul
				class="flex flex-col divide-y divide-border rounded-lg border border-border"
				aria-label={$_('customize.roles_section_title')}
			>
				{#each rows as r (r.key)}
					<li
						class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
						data-testid="category-role-{r.key}"
					>
						<a
							href={href(editPath('roles', r.key))}
							class="min-w-0 rounded-sm font-medium break-words text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
							dir="auto"
						>
							{pickText(r.name, i18n.locale) || r.key}
						</a>
						<span class="text-muted-foreground" data-testid="category-role-level">
							{$_(`roles.power_${r.level}`)}
						</span>
						{#if r.notApplied}
							<span
								class="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"
								data-testid="category-role-not-applied"
							>
								<CircleDashedIcon class="size-3.5 shrink-0" aria-hidden="true" />
								{$_('roles.status_not_applied')}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</details>
