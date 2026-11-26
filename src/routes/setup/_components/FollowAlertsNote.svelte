<!--
  What the follow plugin check (wizard.checkPlugin) found: follow alerts on, off (and how to turn
  them on), or unknown. Nothing until a check ran. Props: wizard.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import type { Wizard } from '$lib/setup/wizard.svelte';

	let { wizard }: { wizard: Wizard } = $props();
</script>

{#if wizard.followAlerts !== null || wizard.pluginCheckFailed}
	<div
		class="flex flex-col gap-1 rounded-xl border border-border bg-muted/50 p-3 text-sm"
		data-testid="follow-alerts-note"
	>
		<p class="font-medium">{$_('followstatus.wizard_title')}</p>
		<p class="text-muted-foreground">
			{$_(
				wizard.pluginCheckFailed
					? 'followstatus.wizard_unknown'
					: wizard.followAlerts
						? 'followstatus.wizard_on'
						: 'followstatus.wizard_off'
			)}
		</p>
	</div>
{/if}
