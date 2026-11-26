<!--
  A file attached to a post (model/files.ts), where its link stood in the post's text: an icon for
  its type, its name, its type and size, and Download; an audio file or a voice note has a player
  above that (Download too). Mounted by PostBody into the placeholder the renderer made
  (fileCards.ts), so it is the same in every layout. Download saves it under its own name
  (forum/files.ts downloadFile); the player streams it from dmart.
  Props: url (the payload URL, in the viewer's scope), ext, size, voice, name.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import FileArchiveIcon from '@lucide/svelte/icons/file-archive';
	import FileMusicIcon from '@lucide/svelte/icons/file-music';
	import FileSpreadsheetIcon from '@lucide/svelte/icons/file-spreadsheet';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import FileTypeIcon from '@lucide/svelte/icons/file-type';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import MicIcon from '@lucide/svelte/icons/mic';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import { downloadFile } from '$lib/forum/files';
	import { i18n } from '$lib/i18n';
	import { formatSize, isAudioExt, lookOf, type FileLook } from '$lib/model/files';

	interface Props {
		url: string;
		ext: string;
		size: number;
		voice: boolean;
		name: string;
	}

	let { url, ext, size, voice, name }: Props = $props();

	const ICONS: Record<FileLook, typeof FileTextIcon> = {
		pdf: FileTextIcon,
		doc: FileTypeIcon,
		sheet: FileSpreadsheetIcon,
		slides: PresentationIcon,
		text: FileTextIcon,
		zip: FileArchiveIcon,
		audio: FileMusicIcon
	};

	const look = $derived(lookOf(ext));
	const Icon = $derived(voice ? MicIcon : ICONS[look]);
	const audio = $derived(isAudioExt(ext));
	const shown = $derived(voice ? $_('attachfiles.voice_note') : name);
	const meta = $derived(
		`${voice ? $_('attachfiles.type_voice') : `${$_(`attachfiles.type_${look}`)} · ${ext.toUpperCase()}`} · ${formatSize(size, i18n.locale)}`
	);
	let busy = $state(false);

	async function download(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await downloadFile(url, voice ? $_('attachfiles.voice_note') : name, ext);
		} catch (e) {
			console.warn('montada: the download failed', e);
			toast.error($_('attachfiles.download_failed'));
		} finally {
			busy = false;
		}
	}
</script>

<span
	class="my-1 flex w-full max-w-md flex-col gap-2 rounded-[10px] border border-border bg-card p-3 font-sans text-sm leading-normal text-card-foreground not-italic"
	data-testid="file-card"
	data-file-kind={voice ? 'voice' : look}
>
	<span class="flex items-center gap-3">
		<span
			class="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
		>
			<Icon class="size-5" aria-hidden="true" />
		</span>
		<span class="flex min-w-0 flex-1 flex-col">
			<span class="truncate font-medium" dir="auto" title={shown} data-testid="file-name"
				>{shown}</span
			>
			<span class="text-xs text-muted-foreground" data-testid="file-meta">{meta}</span>
		</span>
		<button
			type="button"
			class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-60"
			onclick={download}
			disabled={busy}
			aria-label={$_('attachfiles.download_named', { values: { name: shown } })}
		>
			{#if busy}
				<LoaderIcon class="size-3.5 animate-spin" aria-hidden="true" />
			{:else}
				<DownloadIcon class="size-3.5" aria-hidden="true" />
			{/if}
			<span class="max-sm:sr-only">{$_('attachfiles.download')}</span>
		</button>
	</span>
	{#if audio}
		<audio
			class="h-9 w-full"
			controls
			preload="metadata"
			src={url}
			aria-label={shown}
			data-testid="file-player"
		></audio>
	{/if}
</span>
