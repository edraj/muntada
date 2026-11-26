<!--
  Markdown editor: one CodeMirror surface that formats the Markdown in place (codemirror.ts, its
  live-preview decorations in livePreview.ts), under a toolbar (EditorToolbar; `toolbar` picks
  basic or full), with @mention autocomplete under the caret's line (MentionMenu), the profile
  card on resting over a mention chip (MentionCard) and paste/drop image queueing (only when
  features.attachments is on). Queued images show in the text from their local thumbnails; other
  images only where the post view would load them (mediaSrc).
  Files (model/files.ts, when the forum's file setting lets this member attach): Attach file,
  dropped or pasted documents, and Record voice note (VoiceRecorder, when audio is allowed and
  the browser records), each checked by its extension and its first bytes, five per post, queued
  as `[name](pending-file:<id>)` and listed under the text with their size.
  CodeMirror is loaded on mount, a chunk of its own, so a page whose editor never opens downloads
  none of it. Until it arrives an empty area of `rows` lines holds its place (aria-busy) and the
  toolbar is disabled; focus(), append() and `value` set meanwhile take effect once it's there.
  If it fails to load, a message with a retry shows, and `value` is kept. If the retry fails too
  (after a new deployment the old chunk is gone), the button reloads the page instead; with a
  draft, ReplyComposer has the browser ask first.
  Props:
    value ($bindable)  the markdown; typing updates it, and a change from outside (a restored
                       draft, clearing after send) replaces the text, with fresh undo history
    files ($bindable)  queued images and files, append-only: files[i] appears in `value` as
                       `![name](pending:<pendingId(i)>)` (a file: `[name](pending-file:…)`); pass both to
                       createThread/createReply
    label              accessible name of the editor (already translated)
    placeholder?, disabled? (read-only and dimmed), rows? (the starting height in lines),
    invalid?, onsubmit? (Ctrl/Cmd+Enter, consumed), toolbar? ('basic' | 'full'),
    tools?             a snippet drawn at the toolbar's end (the staff's Saved replies button)
  Exports: focus(), append(md) (appends a block, e.g. a quote, as one undo step, and focuses and
  scrolls to the end), insert(text) (puts text in place of the selection, or at the caret, as one
  undo step, and focuses with the caret after it; before CodeMirror is there, appends).
-->
<script lang="ts">
	import { onDestroy, onMount, untrack, type Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import XIcon from '@lucide/svelte/icons/x';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import { Button } from '$lib/components/ui/button';
	import {
		IMAGE_TYPES,
		MediaError,
		PENDING_PREFIX,
		checkMedia,
		downscaleImage,
		mayShrink,
		POST_PHOTO_EDGE,
		pendingId,
		placeholder as placeholderFor
	} from '$lib/forum/media';
	import { fileIds, pictureIds } from '$lib/forum/media';
	import {
		checkFile,
		forumFiles,
		markVoice,
		mayAttachFiles,
		roomFor,
		voiceSupported
	} from '$lib/forum/files';
	import { MENTION_BEFORE_CARET } from '$lib/forum/posting';
	import {
		acceptFor,
		extsFor,
		FILE_PLACEHOLDER,
		FILES_PER_POST,
		filePlaceholder,
		formatSize,
		plainName,
		type FileRefusal
	} from '$lib/model/files';
	import { i18n } from '$lib/i18n';
	import { mediaSrc } from '$lib/markdown';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import type { EditorCallbacks, EditorConfig, EditorHandle } from './codemirror';
	import type { PostRef } from '$lib/model/types';
	import {
		codeEdit,
		continueList,
		detailsBlock,
		diagramBlock,
		DIVIDER,
		formulaEdit,
		insertBlock,
		linkEdit,
		pasteLink,
		shortcutFor,
		tableBlock,
		toggleHeading,
		toggleLines,
		toggleWrap,
		type ToolAction
	} from './markdownEdits';
	import EditorToolbar from './EditorToolbar.svelte';
	import MentionMenu from './MentionMenu.svelte';
	import VoiceRecorder from './VoiceRecorder.svelte';

	interface Props {
		value?: string;
		files?: File[];
		label: string;
		placeholder?: string;
		disabled?: boolean;
		rows?: number;
		invalid?: boolean;
		onsubmit?: () => void;
		/**
		 * 'full' adds headings, table, divider, collapsible section, formula and diagram and the cheat
		 * sheet (default 'basic').
		 */
		toolbar?: 'basic' | 'full';
		/**
		 * Settles once every queued photo is shrunk (they shrink in the background after their
		 * placeholder shows): a form awaits it before it posts `files`.
		 */
		ready?: Promise<void>;
		/** The post being edited, if any: its own pictures show from where it is now (after a move). */
		post?: PostRef;
		/** Drawn at the toolbar's end, after the formatting buttons. */
		tools?: Snippet;
	}

	let {
		value = $bindable(''),
		files = $bindable([]),
		label,
		placeholder,
		disabled = false,
		rows = 6,
		invalid = false,
		onsubmit,
		toolbar = 'basic',
		ready = $bindable(Promise.resolve()),
		post,
		tools
	}: Props = $props();

	const uid = $props.id();
	const listId = `${uid}-mentions`;

	/** CodeMirror's parent. */
	let host = $state<HTMLElement | null>(null);
	/** The positioned box around it, which places the mention list. */
	let frame = $state<HTMLElement | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let filePicker = $state<HTMLInputElement | null>(null);
	/** The voice note recorder is open. */
	let recorder = $state(false);
	/** This browser records (checked once mounted: MediaRecorder is a browser API). */
	let voiceOk = $state(false);
	let menu = $state<ReturnType<typeof MentionMenu> | null>(null);
	let handle = $state.raw<EditorHandle | null>(null);
	let failed = $state(false);
	/** Failed loads so far: from the second, the button reloads the page. */
	let failures = $state(0);
	let mention = $state<{ start: number; query: string } | null>(null);
	let menuTop = $state<number | undefined>(undefined);
	let mentionActive = $state(0);
	let mentionCount = $state(0);
	let dragging = $state(false);
	/** focus() or append() came before CodeMirror: focus the end once it's created. */
	let focusOnLoad = false;
	let destroyed = false;

	const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
	const attachments = $derived(forum.settings?.features.attachments !== false);
	const maxMb = $derived(forum.settings?.features.max_attachment_mb ?? 5);
	const accept = Object.keys(IMAGE_TYPES).join(',');
	const filesSetting = $derived(forumFiles());
	const canFiles = $derived(mayAttachFiles(filesSetting));
	const canVoice = $derived(canFiles && voiceOk && filesSetting.kinds.includes('audio'));
	const fileAccept = $derived(acceptFor(filesSetting.kinds));
	const queued = $derived.by(() => {
		const ids = pictureIds(value);
		return files.map((file, i) => ({ file, id: pendingId(i) })).filter((q) => ids.includes(q.id));
	});
	const queuedFiles = $derived.by(() => {
		const ids = fileIds(value);
		const names = new Map(
			[...value.matchAll(FILE_PLACEHOLDER)].map((m) => [m[2], plainName(m[1])])
		);
		return files
			.map((file, i) => ({ file, id: pendingId(i), name: names.get(pendingId(i)) ?? file.name }))
			.filter((q) => ids.includes(q.id));
	});
	const activeOption = $derived(
		mention && mentionCount > 0 ? `${listId}-${mentionActive}` : undefined
	);
	const config = $derived<EditorConfig>({
		label,
		placeholder,
		disabled,
		invalid,
		listbox: activeOption ? { controls: listId, active: activeOption } : undefined
	});

	// Thumbnails of queued images are local blob: URLs (nothing leaves the browser).
	const thumbs = new WeakMap<File, string>();
	const created: string[] = [];
	function thumb(file: File): string {
		let url = thumbs.get(file);
		if (!url) {
			url = URL.createObjectURL(file);
			thumbs.set(file, url);
			created.push(url);
		}
		return url;
	}
	onDestroy(() => created.forEach((u) => URL.revokeObjectURL(u)));

	/** What an image in the text shows: a queued file's thumbnail, or what the post view loads. */
	function resolveMedia(url: string): string | null {
		// called inside CodeMirror's updates, some of which an effect starts: track nothing here
		return untrack(() => {
			if (!url.startsWith(PENDING_PREFIX)) return mediaSrc(url, post);
			const id = url.slice(PENDING_PREFIX.length);
			const file = files.find((_file, i) => pendingId(i) === id);
			return file ? thumb(file) : null;
		});
	}

	const callbacks: EditorCallbacks = {
		onchange: (doc) => (value = doc),
		oncaret: detectMention,
		onkeydown,
		onpaste,
		ondragover,
		ondragleave: () => (dragging = false),
		ondrop,
		onblur: () => setTimeout(() => (mention = null), 120),
		onscroll: () => (mention = null)
	};

	async function load(): Promise<void> {
		failed = false;
		const createEditor = await import('./codemirror').then(
			(m) => m.createEditor,
			(e: unknown) => {
				if (!destroyed) {
					console.warn('montada: the editor failed to load', e);
					failures++;
					failed = true;
				}
				return null;
			}
		);
		if (!createEditor || destroyed || handle || !host) return;
		handle = createEditor(host, value, config, resolveMedia, callbacks);
		if (focusOnLoad) {
			focusOnLoad = false;
			handle.focusEnd();
		}
	}

	/** The button goes away with the message: the keyboard goes to the editor once it's there. */
	function retry(): void {
		focusOnLoad = true;
		void load();
	}

	onMount(() => {
		voiceOk = voiceSupported();
		void load();
		return () => {
			destroyed = true;
			handle?.destroy();
		};
	});

	// The label, placeholder, states and the mention list's ids go to CodeMirror's content element.
	$effect(() => {
		handle?.configure(config);
	});

	// A `value` set from outside (a restored draft, clearing after send) replaces the text with
	// fresh undo history, so Ctrl+Z never brings back a sent post. Typing, append() and unqueue()
	// keep the two equal and never come through here.
	$effect(() => {
		const h = handle;
		const next = value;
		if (!h || next === h.text()) return;
		h.reset(next);
		mention = null; // a reset moves the caret without calling oncaret
	});

	export async function focus(): Promise<void> {
		if (handle) handle.focus();
		else focusOnLoad = true;
	}

	export async function append(md: string): Promise<void> {
		const sep = value && !value.endsWith('\n\n') ? (value.endsWith('\n') ? '\n' : '\n\n') : '';
		const next = value + sep + md;
		if (!handle) {
			value = next;
			focusOnLoad = true;
			return;
		}
		handle.replace(next);
		value = next;
		handle.focusEnd();
	}

	export async function insert(text: string): Promise<void> {
		const h = handle;
		if (!h) return append(text);
		const { start, end } = h.sel();
		const caret = start + text.length;
		// one undo step; it focuses and scrolls the caret into view
		h.apply({ from: start, to: end, insert: text, selStart: caret, selEnd: caret });
	}

	/** The formula a new `$$` block starts with, selected to type over (TeX reads the same in any language). */
	const FORMULA_SAMPLE = 'a^2 + b^2 = c^2';

	function run(action: ToolAction): void {
		const h = handle;
		if (!h) return;
		const s = h.sel();
		switch (action) {
			case 'bold':
				return h.apply(toggleWrap(s, '**'));
			case 'italic':
				return h.apply(toggleWrap(s, '_'));
			case 'strike':
				return h.apply(toggleWrap(s, '~~'));
			case 'spoiler':
				return h.apply(toggleWrap(s, '||'));
			case 'link':
				return h.apply(linkEdit(s));
			case 'code':
				return h.apply(codeEdit(s));
			case 'quote':
			case 'bullet':
			case 'numbered':
				return h.apply(toggleLines(s, action));
			case 'heading2':
			case 'heading3':
			case 'heading4':
				return h.apply(toggleHeading(s, Number(action.slice(7)) as 2 | 3 | 4));
			case 'table': {
				const t = tableBlock(
					$_('post.editor_table_column', { values: { n: 1 } }),
					$_('post.editor_table_column', { values: { n: 2 } })
				);
				return h.apply(insertBlock({ ...s, start: s.end }, t.block, t.select));
			}
			case 'divider':
				return h.apply(insertBlock({ ...s, start: s.end }, DIVIDER));
			case 'details': {
				const picked = s.text.slice(s.start, s.end);
				const d = detailsBlock(
					$_('post.editor_details_summary'),
					picked || $_('post.editor_details_body')
				);
				return h.apply(insertBlock(s, d.block, d.select));
			}
			case 'formula':
				return h.apply(formulaEdit(s, FORMULA_SAMPLE));
			case 'diagram': {
				const d = diagramBlock(
					$_('mathdiagrams.editor_diagram_start'),
					$_('mathdiagrams.editor_diagram_end')
				);
				return h.apply(insertBlock({ ...s, start: s.end }, d.block, d.select));
			}
		}
	}

	function mediaMessage(err: MediaError, file: File): string {
		if (err.code === 'too_large')
			return $_('post.upload_too_large', { values: { name: file.name, max: maxMb } });
		if (err.code === 'not_image')
			return $_('post.upload_not_image', { values: { name: file.name } });
		return $_('post.upload_disabled');
	}

	function fileMessage(why: FileRefusal | 'too_many', name: string): string {
		const values = { name, max: why === 'too_many' ? FILES_PER_POST : filesSetting.max_mb };
		return $_(`attachfiles.err_${why}`, { values });
	}

	/** Inserts `parts` (placeholders), each on its own line, at the caret, as one edit. */
	function insertLines(parts: string[]): void {
		const h = handle;
		if (!h || !parts.length) return;
		const { text, start, end } = h.sel();
		const lead = start > 0 && text[start - 1] !== '\n' ? '\n' : '';
		const trail = text[end] === '\n' ? '' : '\n';
		const insert = lead + parts.join('\n') + trail;
		const caret = start + insert.length;
		h.apply({ from: start, to: end, insert, selStart: caret, selEnd: caret });
	}

	/**
	 * Queues the accepted files (an allowed kind by name and by their first bytes, within the size
	 * limit and five per post) and inserts their placeholders at the caret; says why each other
	 * one was refused. `name` names them in the text (a voice note's), else their own names.
	 */
	async function addAttachments(picked: File[], name?: string): Promise<void> {
		if (!handle || !canFiles || !picked.length) return;
		const ok: File[] = [];
		for (const file of picked) {
			const why = await checkFile(file, filesSetting);
			if (why) toast.error(fileMessage(why, file.name));
			else ok.push(file);
		}
		if (destroyed || !handle || !ok.length) return;
		let room = roomFor(value);
		let next = files;
		const parts: string[] = [];
		for (const file of ok) {
			if (room <= 0) {
				toast.error(fileMessage('too_many', file.name));
				break;
			}
			parts.push(filePlaceholder(pendingId(next.length), name ?? file.name));
			next = [...next, file];
			room--;
		}
		if (!parts.length) return;
		files = next;
		insertLines(parts);
	}

	function onvoice(file: File): void {
		recorder = false;
		void addAttachments([markVoice(file)], $_('attachfiles.voice_note'));
	}

	/**
	 * Queues accepted images and inserts their placeholders, each on its own line, at once; the
	 * photos are then shrunk one at a time in the background (`ready` settles when done). A photo
	 * over the size limit is queued when it may fit once shrunk, and taken out again if it doesn't.
	 */
	function addFiles(picked: File[]): void {
		if (!handle || !attachments || !picked.length) return;
		let next = files;
		const parts: string[] = [];
		const queued: { index: number; id: string; file: File }[] = [];
		for (const file of picked) {
			const err = checkMedia(file);
			if (err && !(err.code === 'too_large' && mayShrink(file))) {
				toast.error(mediaMessage(err, file));
				continue;
			}
			const id = pendingId(next.length);
			parts.push(placeholderFor(id, file.name));
			queued.push({ index: next.length, id, file });
			next = [...next, file];
		}
		if (!parts.length) return;
		files = next;
		insertLines(parts);
		ready = ready.then(() => shrinkQueued(queued));
	}

	/** Shrinks queued photos in turn (one decoded at a time) and swaps each into `files`. */
	async function shrinkQueued(queued: { index: number; id: string; file: File }[]): Promise<void> {
		for (const q of queued) {
			const small = await downscaleImage(q.file, POST_PHOTO_EDGE);
			// the form posted or reset meanwhile: its files are no longer these
			if (destroyed || files[q.index] !== q.file) continue;
			if (small !== q.file) files = files.map((f, i) => (i === q.index ? small : f));
			const err = checkMedia(small);
			if (err) {
				toast.error(mediaMessage(err, q.file));
				unqueue(q.id);
			}
		}
	}

	/** Takes a queued picture or file out of the text (its file stays queued, never uploaded). */
	function unqueue(id: string): void {
		const re = new RegExp(
			`\\n?(?:!\\[(?:\\\\.|[^\\\\\\]])*\\]\\(pending:${id}\\)|\\[(?:\\\\.|[^\\\\\\]])*\\]\\(pending-file:${id}\\))`,
			'g'
		);
		const next = value.replace(re, '');
		handle?.replace(next);
		value = next;
	}

	function onpaste(e: ClipboardEvent): boolean {
		const h = handle;
		if (disabled || !h) return false;
		const pasted = Array.from(e.clipboardData?.files ?? []);
		const images = attachments ? pasted.filter((f) => f.type.startsWith('image/')) : [];
		const others = canFiles ? pasted.filter((f) => !f.type.startsWith('image/')) : [];
		if (images.length || others.length) {
			e.preventDefault();
			addFiles(images);
			void addAttachments(others);
			return true;
		}
		const link = pasteLink(h.sel(), e.clipboardData?.getData('text/plain') ?? '');
		if (!link) return false;
		e.preventDefault();
		h.apply(link);
		return true;
	}

	function hasFiles(e: DragEvent): boolean {
		return Array.from(e.dataTransfer?.types ?? []).includes('Files');
	}

	function ondragover(e: DragEvent): boolean {
		if ((!attachments && !canFiles) || disabled || !hasFiles(e)) return false;
		e.preventDefault();
		dragging = true;
		return true;
	}

	function ondrop(e: DragEvent): boolean {
		dragging = false;
		if ((!attachments && !canFiles) || disabled || !hasFiles(e)) return false;
		e.preventDefault();
		const dropped = Array.from(e.dataTransfer?.files ?? []);
		// a picture goes in as a picture; anything else as a file when files are on (else the
		// picture check says it is not a picture)
		const isPicture = (f: File) => f.type.startsWith('image/') && !f.type.includes('svg');
		const others = canFiles ? dropped.filter((f) => !isPicture(f)) : [];
		addFiles(dropped.filter((f) => !others.includes(f)));
		void addAttachments(others);
		return true;
	}

	function onpick(e: Event): void {
		const input = e.currentTarget as HTMLInputElement;
		addFiles(Array.from(input.files ?? []));
		input.value = '';
	}

	function onpickFiles(e: Event): void {
		const input = e.currentTarget as HTMLInputElement;
		void addAttachments(Array.from(input.files ?? []));
		input.value = '';
	}

	/** Opens the mention list on `@name` right before the caret, under the caret's line. */
	function detectMention(): void {
		const h = handle;
		const s = h?.sel();
		if (!h || !s || s.start !== s.end) {
			mention = null;
			return;
		}
		const caret = s.start;
		const m = MENTION_BEFORE_CARET.exec(s.text.slice(Math.max(0, caret - 80), caret));
		if (!m) {
			mention = null;
			return;
		}
		mention = { start: caret - m[1].length - 1, query: m[1] };
		const bottom = h.caretBottom();
		menuTop =
			bottom === null || !frame ? undefined : bottom - frame.getBoundingClientRect().top + 4;
	}

	function pickMention(user: string): void {
		const at = mention;
		const h = handle;
		if (!at || !h) return;
		mention = null;
		const insert = `@${user} `;
		const caret = at.start + insert.length;
		h.apply({ from: at.start, to: h.sel().start, insert, selStart: caret, selEnd: caret });
	}

	/** True when it handled the key (and prevented its default). */
	function onkeydown(e: KeyboardEvent): boolean {
		const h = handle;
		if (!h || disabled) return false;
		if (mention && mentionCount > 0) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				menu?.move(e.key === 'ArrowDown' ? 1 : -1);
				return true;
			}
			if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && menu?.choose()) {
				e.preventDefault();
				return true;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				mention = null;
				return true;
			}
		}
		const mod = e.ctrlKey || e.metaKey;
		if (mod && e.key === 'Enter' && onsubmit) {
			// consumed, so the new-thread form's own chord doesn't post a second time
			e.preventDefault();
			onsubmit();
			return true;
		}
		const action = shortcutFor(e, mac);
		if (action) {
			e.preventDefault();
			run(action);
			return true;
		}
		// Enter continues a list, except while an input method composes; otherwise CodeMirror's
		// own Enter makes a plain line break
		if (e.key === 'Enter' && !e.shiftKey && !mod && !e.isComposing && e.keyCode !== 229) {
			const next = continueList(h.sel());
			if (next) {
				e.preventDefault();
				h.apply(next);
				return true;
			}
		}
		return false;
	}
</script>

<div
	class={cn(
		'rounded-lg border border-input bg-background focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50',
		invalid && 'border-destructive',
		dragging && 'border-primary ring-3 ring-primary/30'
	)}
>
	<div class="flex flex-wrap items-center gap-1 border-b border-border px-1.5 py-1">
		<EditorToolbar
			kind={toolbar}
			disabled={disabled || !handle}
			{attachments}
			{mac}
			onaction={run}
			onimage={() => picker?.click()}
			files={canFiles}
			voice={canVoice}
			onfile={() => filePicker?.click()}
			onvoice={() => (recorder = !recorder)}
		/>
		{#if tools}
			<div class="ms-auto flex items-center">{@render tools()}</div>
		{/if}
		{#if attachments}
			<input
				bind:this={picker}
				type="file"
				class="hidden"
				{accept}
				multiple
				tabindex="-1"
				aria-hidden="true"
				onchange={onpick}
			/>
		{/if}
		{#if canFiles}
			<input
				bind:this={filePicker}
				type="file"
				class="hidden"
				accept={fileAccept}
				multiple
				tabindex="-1"
				aria-hidden="true"
				data-testid="file-picker"
				onchange={onpickFiles}
			/>
		{/if}
	</div>
	{#if recorder && canVoice}
		<VoiceRecorder onattach={onvoice} onclose={() => (recorder = false)} />
	{/if}

	<div bind:this={frame} class="relative">
		<div
			bind:this={host}
			style="--editor-rows: {rows}"
			class={cn(
				'min-h-[calc(var(--editor-rows)*1.5em+1rem)] text-base md:text-sm',
				disabled && 'cursor-not-allowed opacity-50'
			)}
			aria-busy={handle || failed ? undefined : 'true'}
		></div>
		{#if failed}
			<div
				role="alert"
				class="absolute inset-0 flex flex-wrap items-center justify-center gap-3 p-3 text-sm text-destructive"
			>
				{$_('post.editor_load_failed')}
				{#if failures > 1}
					<Button variant="outline" size="sm" onclick={() => location.reload()}>
						{$_('post.editor_reload')}
					</Button>
				{:else}
					<Button variant="outline" size="sm" onclick={retry}>
						{$_('common.retry')}
					</Button>
				{/if}
			</div>
		{/if}
		{#if mention}
			<MentionMenu
				bind:this={menu}
				bind:active={mentionActive}
				bind:count={mentionCount}
				query={mention.query}
				id={listId}
				top={menuTop}
				onpick={pickMention}
			/>
		{/if}
	</div>
	<MentionCard root={host} />

	{#if queued.length}
		<ul
			class="flex flex-wrap gap-2 border-t border-border p-2"
			aria-label={$_('post.queued_images')}
		>
			{#each queued as q (q.id)}
				<li class="relative">
					<img
						src={thumb(q.file)}
						alt={q.file.name}
						class="size-16 rounded-md border border-border object-cover"
					/>
					<button
						type="button"
						class="absolute -end-1.5 -top-1.5 inline-flex size-5 items-center justify-center rounded-full bg-foreground text-background"
						aria-label={$_('post.remove_image', { values: { name: q.file.name } })}
						onclick={() => unqueue(q.id)}
						{disabled}
					>
						<XIcon class="size-3" aria-hidden="true" />
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if queuedFiles.length}
		<ul
			class="flex flex-col gap-1.5 border-t border-border p-2"
			aria-label={$_('attachfiles.queued_files')}
		>
			{#each queuedFiles as q (q.id)}
				<li
					class="flex max-w-md items-center gap-2 rounded-md border border-border bg-muted/40 py-1 ps-2.5 pe-1 text-sm"
					data-testid="queued-file"
				>
					<span class="min-w-0 flex-1 truncate" dir="auto">{q.name}</span>
					<span class="shrink-0 text-xs text-muted-foreground">
						{formatSize(q.file.size, i18n.locale)}
					</span>
					<button
						type="button"
						class="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
						aria-label={$_('attachfiles.remove_file', { values: { name: q.name } })}
						onclick={() => unqueue(q.id)}
						{disabled}
					>
						<XIcon class="size-3.5" aria-hidden="true" />
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if attachments || canFiles}
		<div class="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
			{#if attachments}
				<p>{$_('post.editor_hint_images', { values: { max: maxMb } })}</p>
			{/if}
			{#if canFiles}
				<p>
					{$_('attachfiles.hint', {
						values: {
							exts: extsFor(filesSetting.kinds)
								.map((x) => x.toUpperCase())
								.join(', '),
							max: filesSetting.max_mb,
							count: FILES_PER_POST
						}
					})}
				</p>
			{/if}
		</div>
	{/if}
</div>
