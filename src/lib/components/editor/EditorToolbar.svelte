<!--
  The editor's button row: renders buttons and emits actions, no text logic (Editor.run does it).
  Buttons with a keyboard shortcut are named "{name} ({keys})" and carry aria-keyshortcuts.
  Props:
    kind         'basic' (bold, italic, link, quote, code, list, image) or 'full' (adds headings,
                 strikethrough, spoiler, numbered list, table, divider, collapsible section, the
                 formula-or-diagram menu, formatting help)
    disabled, attachments (shows the image button), mac (Cmd glyphs in tooltips)
    files (shows Attach file), voice (shows Record voice note)
    onaction(action)  a ToolAction; onimage()  open the image picker; onfile()  open the file
    picker; onvoice()  open the voice note recorder
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BoldIcon from '@lucide/svelte/icons/bold';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import CodeIcon from '@lucide/svelte/icons/code';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import HeadingIcon from '@lucide/svelte/icons/heading-2';
	import ImageIcon from '@lucide/svelte/icons/image';
	import ItalicIcon from '@lucide/svelte/icons/italic';
	import LinkIcon from '@lucide/svelte/icons/link';
	import MicIcon from '@lucide/svelte/icons/mic';
	import PaperclipIcon from '@lucide/svelte/icons/paperclip';
	import ListIcon from '@lucide/svelte/icons/list';
	import ListOrderedIcon from '@lucide/svelte/icons/list-ordered';
	import MinusIcon from '@lucide/svelte/icons/minus';
	import SigmaIcon from '@lucide/svelte/icons/sigma';
	import QuoteIcon from '@lucide/svelte/icons/text-quote';
	import StrikethroughIcon from '@lucide/svelte/icons/strikethrough';
	import TableIcon from '@lucide/svelte/icons/table';
	import WorkflowIcon from '@lucide/svelte/icons/workflow';
	import ChevronsDownUpIcon from '@lucide/svelte/icons/chevrons-down-up';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { i18n } from '$lib/i18n';
	import { ariaKeys, hasShortcut, keysLabel, type ToolAction } from './markdownEdits';
	import MarkdownHelp from './MarkdownHelp.svelte';

	interface Props {
		kind: 'basic' | 'full';
		disabled: boolean;
		attachments: boolean;
		mac: boolean;
		onaction: (action: ToolAction) => void;
		onimage: () => void;
		files?: boolean;
		voice?: boolean;
		onfile?: () => void;
		onvoice?: () => void;
	}

	let {
		kind,
		disabled,
		attachments,
		mac,
		onaction,
		onimage,
		files = false,
		voice = false,
		onfile,
		onvoice
	}: Props = $props();

	type Tool = { key: string; icon: typeof BoldIcon; action: ToolAction };
	const B = (key: string, icon: Tool['icon'], action: ToolAction): Tool => ({ key, icon, action });

	const BASIC: Tool[] = [
		B('bold', BoldIcon, 'bold'),
		B('italic', ItalicIcon, 'italic'),
		B('link', LinkIcon, 'link'),
		B('quote', QuoteIcon, 'quote'),
		B('code', CodeIcon, 'code'),
		B('list', ListIcon, 'bullet')
	];
	const TEXT: Tool[] = [
		B('bold', BoldIcon, 'bold'),
		B('italic', ItalicIcon, 'italic'),
		B('strike', StrikethroughIcon, 'strike'),
		B('spoiler', EyeOffIcon, 'spoiler')
	];
	const BLOCKS: Tool[] = [
		B('quote', QuoteIcon, 'quote'),
		B('list', ListIcon, 'bullet'),
		B('numbered', ListOrderedIcon, 'numbered'),
		B('code', CodeIcon, 'code')
	];
	const LINK = B('link', LinkIcon, 'link');
	const INSERTS: Tool[] = [
		B('table', TableIcon, 'table'),
		B('divider', MinusIcon, 'divider'),
		B('details', ChevronsDownUpIcon, 'details')
	];
	const MATH_DIAGRAMS = [
		{ key: 'formula', icon: SigmaIcon, action: 'formula' },
		{ key: 'diagram', icon: WorkflowIcon, action: 'diagram' }
	] as const;
	const HEADINGS = [
		{ level: 2, action: 'heading2' },
		{ level: 3, action: 'heading3' },
		{ level: 4, action: 'heading4' }
	] as const;

	const btn =
		'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50';

	// isolate the key names so they keep their order inside Arabic text
	const FSI = String.fromCodePoint(0x2068);
	const PDI = String.fromCodePoint(0x2069);

	// closed by a pick or an outside click: the editor already has focus, keep it there
	let keepFocus = false;

	function name(tool: Tool): string {
		const plain = $_(`post.editor_${tool.key}`);
		return hasShortcut(tool.action)
			? $_('post.editor_with_keys', {
					values: { name: plain, keys: `${FSI}${keysLabel(tool.action, mac)}${PDI}` }
				})
			: plain;
	}
</script>

{#snippet button(tool: Tool)}
	<button
		type="button"
		class={btn}
		title={name(tool)}
		aria-label={name(tool)}
		aria-keyshortcuts={hasShortcut(tool.action) ? ariaKeys(tool.action, mac) : undefined}
		{disabled}
		onclick={() => onaction(tool.action)}
	>
		<tool.icon class="size-4" aria-hidden="true" />
	</button>
{/snippet}

{#snippet separator()}
	<span class="mx-0.5 h-4 w-px bg-border" aria-hidden="true"></span>
{/snippet}

{#snippet headingMenu()}
	<DropdownMenu.Root dir={i18n.dir}>
		<DropdownMenu.Trigger {disabled}>
			{#snippet child({ props })}
				<button
					{...props}
					type="button"
					class={`${btn} w-auto gap-0.5 px-1`}
					title={$_('post.editor_heading')}
					aria-label={$_('post.editor_heading')}
				>
					<HeadingIcon class="size-4" aria-hidden="true" />
					<ChevronDownIcon class="size-3" aria-hidden="true" />
				</button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content
			class="w-auto min-w-40"
			onInteractOutside={() => (keepFocus = true)}
			onCloseAutoFocus={(e) => {
				if (keepFocus) e.preventDefault();
				keepFocus = false;
			}}
		>
			{#each HEADINGS as h (h.level)}
				<DropdownMenu.Item
					onSelect={() => {
						keepFocus = true;
						onaction(h.action);
					}}
				>
					{$_(`post.editor_heading_${h.level}`)}
				</DropdownMenu.Item>
			{/each}
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/snippet}

{#snippet mathMenu()}
	<DropdownMenu.Root dir={i18n.dir}>
		<DropdownMenu.Trigger {disabled}>
			{#snippet child({ props })}
				<button
					{...props}
					type="button"
					class={`${btn} w-auto gap-0.5 px-1`}
					title={$_('mathdiagrams.editor_menu')}
					aria-label={$_('mathdiagrams.editor_menu')}
				>
					<SigmaIcon class="size-4" aria-hidden="true" />
					<ChevronDownIcon class="size-3" aria-hidden="true" />
				</button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content
			class="w-auto min-w-40"
			onInteractOutside={() => (keepFocus = true)}
			onCloseAutoFocus={(e) => {
				if (keepFocus) e.preventDefault();
				keepFocus = false;
			}}
		>
			{#each MATH_DIAGRAMS as item (item.key)}
				<DropdownMenu.Item
					onSelect={() => {
						keepFocus = true;
						onaction(item.action);
					}}
				>
					<item.icon class="size-4" aria-hidden="true" />
					{$_(`mathdiagrams.editor_${item.key}`)}
				</DropdownMenu.Item>
			{/each}
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/snippet}

{#snippet imageButton()}
	{#if attachments}
		<button
			type="button"
			class={btn}
			title={$_('post.editor_image')}
			aria-label={$_('post.editor_image')}
			{disabled}
			onclick={onimage}
		>
			<ImageIcon class="size-4" aria-hidden="true" />
		</button>
	{/if}
{/snippet}

{#snippet fileButtons()}
	{#if files}
		<button
			type="button"
			class={btn}
			title={$_('attachfiles.editor_attach')}
			aria-label={$_('attachfiles.editor_attach')}
			{disabled}
			onclick={() => onfile?.()}
		>
			<PaperclipIcon class="size-4" aria-hidden="true" />
		</button>
	{/if}
	{#if voice}
		<button
			type="button"
			class={btn}
			title={$_('attachfiles.editor_record')}
			aria-label={$_('attachfiles.editor_record')}
			{disabled}
			onclick={() => onvoice?.()}
		>
			<MicIcon class="size-4" aria-hidden="true" />
		</button>
	{/if}
{/snippet}

<div
	class="ms-auto flex flex-wrap items-center gap-0.5"
	role="toolbar"
	aria-label={$_('post.editor_toolbar')}
>
	{#if kind === 'full'}
		{@render headingMenu()}
		{#each TEXT as tool (tool.key)}
			{@render button(tool)}
		{/each}
		{@render separator()}
		{#each BLOCKS as tool (tool.key)}
			{@render button(tool)}
		{/each}
		{@render separator()}
		{@render button(LINK)}
		{@render imageButton()}
		{@render fileButtons()}
		{#each INSERTS as tool (tool.key)}
			{@render button(tool)}
		{/each}
		{@render mathMenu()}
		{@render separator()}
		<MarkdownHelp />
	{:else}
		{#each BASIC as tool (tool.key)}
			{@render button(tool)}
		{/each}
		{@render imageButton()}
		{@render fileButtons()}
	{/if}
</div>
