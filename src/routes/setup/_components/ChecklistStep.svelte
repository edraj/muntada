<!--
  Step 5: the config.env lines this install needs (spec §11), each with a copy button, the
  same-site note, and the optional shortcut that spares the forum admin the server-admin prompt
  for custom roles (custom roles spec, "Permissions and installer"). The CORS line is marked
  verified when this page reached a cross-origin dmart.
  Also checks the montada_follow plugin (wizard.checkPlugin) and says how to turn on follow
  alerts when it is off.
  Props: wizard, space (config.space), origin (the forum's origin), dmartUrl.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { Button } from '$lib/components/ui/button';
	import { roleName } from '$lib/model/names';
	import type { Wizard } from '$lib/setup/wizard.svelte';
	import FollowAlertsNote from './FollowAlertsNote.svelte';

	let {
		wizard,
		space,
		origin,
		dmartUrl
	}: { wizard: Wizard; space: string; origin: string; dmartUrl: string } = $props();

	// every entry to this step re-checks the plugin
	onMount(() => {
		void wizard.checkPlugin();
	});

	const crossOrigin = $derived.by(() => {
		try {
			return new URL(dmartUrl, origin).origin !== origin;
		} catch {
			return false;
		}
	});

	const lines = $derived([
		{
			text: `USER_CREATE_DEFAULT_ROLE="${roleName(space, 'member')}"`,
			note: 'setup.line_default_role',
			verified: false
		},
		{
			text: `MANAGEMENT_EXEMPT_ROLES="${roleName(space, 'admin')}"`,
			note: 'setup.line_exempt',
			verified: false
		},
		{ text: 'IS_REGISTRABLE=true', note: 'setup.line_registrable', verified: false },
		{ text: `ALLOWED_CORS_ORIGINS="${origin}"`, note: 'setup.line_cors', verified: crossOrigin },
		// dmart's default: stated, so a server that turned it off turns it back on
		{ text: 'ENFORCE_FOLDER_CONTENT_POLICY=true', note: 'setup.line_enforce', verified: false }
	]);

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			toast.success($_('setup.copied'));
		} catch {
			toast.error($_('setup.copy_failed'));
		}
	}
</script>

<div class="flex flex-col gap-4">
	<p class="text-sm text-muted-foreground">{$_('setup.checklist_intro')}</p>

	<ul class="flex flex-col gap-3">
		{#each lines as line (line.text)}
			<li class="flex flex-col gap-1.5 rounded-xl border border-border p-3">
				<div class="flex items-center gap-2">
					<code
						dir="ltr"
						class="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-nowrap text-foreground select-all"
					>
						{line.text}
					</code>
					<Button
						variant="outline"
						size="icon-sm"
						aria-label={$_('setup.copy_line', { values: { line: line.text } })}
						title={$_('setup.copy')}
						onclick={() => copy(line.text)}
					>
						<CopyIcon aria-hidden="true" />
					</Button>
				</div>
				<p class="text-xs text-muted-foreground">{$_(line.note)}</p>
				{#if line.verified}
					<p class="flex items-center gap-1.5 text-xs text-primary">
						<CircleCheckIcon class="size-3.5" aria-hidden="true" />
						{$_('setup.cors_verified')}
					</p>
				{/if}
			</li>
		{/each}
	</ul>

	<div>
		<Button variant="outline" onclick={() => copy(lines.map((l) => l.text).join('\n'))}>
			<CopyIcon aria-hidden="true" />
			{$_('setup.copy_all')}
		</Button>
	</div>

	<div class="flex flex-col gap-1 rounded-xl border border-border bg-muted/50 p-3 text-sm">
		<p class="font-medium">{$_('setup.same_site_title')}</p>
		<p class="text-muted-foreground">{$_('setup.same_site')}</p>
	</div>

	<div
		class="flex flex-col gap-1 rounded-xl border border-border bg-muted/50 p-3 text-sm"
		data-testid="roles-shortcut-note"
	>
		<p class="font-medium">{$_('setup.roles_shortcut_title')}</p>
		<p class="text-muted-foreground">{$_('setup.roles_shortcut_note')}</p>
	</div>

	<div
		class="flex flex-col gap-1 rounded-xl border border-border bg-muted/50 p-3 text-sm"
		data-testid="seo-checklist-note"
	>
		<p class="font-medium">{$_('seo.wizard_note_title')}</p>
		<p class="text-muted-foreground">{$_('seo.wizard_note_body')}</p>
	</div>

	<FollowAlertsNote {wizard} />
</div>
