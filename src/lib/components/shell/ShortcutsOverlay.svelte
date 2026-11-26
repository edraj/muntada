<script lang="ts">
	import { _ } from 'svelte-i18n';
	import * as Dialog from '$lib/components/ui/dialog';
	import { KEYMAP, shortcutHelp, type ShortcutAction } from '$lib/keyboard.svelte';

	const LISTED: { action: ShortcutAction; keys: string[] }[] = [
		{ action: 'next', keys: ['j'] },
		{ action: 'prev', keys: ['k'] },
		{ action: 'open', keys: ['o', 'Enter'] },
		{ action: 'reply', keys: ['r'] },
		{ action: 'quote', keys: ['q'] },
		{ action: 'new', keys: ['n'] },
		{ action: 'follow', keys: ['f'] },
		{ action: 'search', keys: ['/'] },
		{ action: 'back', keys: ['Escape'] },
		{ action: 'help', keys: ['?'] }
	];

	// Guard against drift from the keymap.
	const rows = LISTED.map((r) => ({ ...r, keys: r.keys.filter((k) => KEYMAP[k] === r.action) }));

	// Content inside an open dialog never triggers shortcuts; `?` still closes it.
	function onkeydown(e: KeyboardEvent) {
		if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
			e.preventDefault();
			shortcutHelp.open = false;
		}
	}
</script>

<Dialog.Root bind:open={shortcutHelp.open}>
	<Dialog.Content showCloseButton={false} {onkeydown}>
		<Dialog.Header>
			<Dialog.Title>{$_('keys.title')}</Dialog.Title>
			<Dialog.Description>{$_('keys.description')}</Dialog.Description>
		</Dialog.Header>
		<dl class="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2">
			{#each rows as row (row.action)}
				<dt>{$_(`keys.${row.action}`)}</dt>
				<dd class="flex gap-1">
					{#each row.keys as key (key)}
						<kbd class="rounded-md border border-border bg-muted px-1.5 py-0.5 text-xs">{key}</kbd>
					{/each}
				</dd>
			{/each}
		</dl>
	</Dialog.Content>
</Dialog.Root>
