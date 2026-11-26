<!--
  Jawab's slim footer: the language and light/dark switches, the forum's Rules and About pages
  once written (FooterPageLinks), and the forum's name. It holds the only Prefs on the page, at
  every width. Props: none.
-->
<script lang="ts">
	import FooterPageLinks from '$lib/components/shell/FooterPageLinks.svelte';
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { forum } from '$lib/state/forum.svelte';

	const name = $derived(forum.settings ? pickText(forum.settings.name, i18n.locale) : '');
</script>

<footer class="border-t border-border bg-card">
	<div
		class="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground"
	>
		<Prefs side="top" />
		<FooterPageLinks />
		<bdi class="font-medium">{name}</bdi>
	</div>
</footer>
