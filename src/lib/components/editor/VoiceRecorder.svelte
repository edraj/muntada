<!--
  The composer's voice note recorder (model/files.ts), a panel under the editor's toolbar:
  Start recording (the browser asks for the microphone), a running timer that stops by itself
  at five minutes, then the recording to listen to with Attach voice note, Record again and
  Discard. Nothing leaves the browser until the post is sent: Attach hands the recording to the
  editor as a queued file. The microphone is released as soon as a recording stops, and on close.
  Props: onattach(file) (a File named voice-note.<ext>), onclose().
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import CircleIcon from '@lucide/svelte/icons/circle';
	import MicIcon from '@lucide/svelte/icons/mic';
	import RotateIcon from '@lucide/svelte/icons/rotate-ccw';
	import SquareIcon from '@lucide/svelte/icons/square';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { voiceRecordingType } from '$lib/forum/files';
	import { clock, VOICE_MAX_SECONDS, voiceExt } from '$lib/model/files';

	interface Props {
		onattach: (file: File) => void;
		onclose: () => void;
	}

	let { onattach, onclose }: Props = $props();

	const uid = $props.id();
	const maxMinutes = VOICE_MAX_SECONDS / 60;

	let phase = $state<'idle' | 'asking' | 'recording' | 'review'>('idle');
	let error = $state<string | null>(null);
	let note = $state<string | null>(null);
	let elapsed = $state(0);
	let recording = $state<{ blob: Blob; url: string } | null>(null);

	let stream: MediaStream | null = null;
	let recorder: MediaRecorder | null = null;
	let timer: ReturnType<typeof setInterval> | undefined;
	let startedAt = 0;
	let destroyed = false;

	function release(): void {
		clearInterval(timer);
		timer = undefined;
		for (const t of stream?.getTracks() ?? []) t.stop();
		stream = null;
	}

	function drop(): void {
		if (recording) URL.revokeObjectURL(recording.url);
		recording = null;
	}

	async function start(): Promise<void> {
		error = null;
		note = null;
		drop();
		phase = 'asking';
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		} catch (e) {
			console.warn('montada: no microphone', e);
			phase = 'idle';
			error = $_('attachfiles.record_denied');
			return;
		}
		if (destroyed) return release();
		const type = voiceRecordingType();
		const chunks: Blob[] = [];
		try {
			recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
		} catch (e) {
			console.warn('montada: MediaRecorder refused', e);
			release();
			phase = 'idle';
			error = $_('attachfiles.record_failed');
			return;
		}
		const rec = recorder;
		rec.ondataavailable = (e) => {
			if (e.data.size) chunks.push(e.data);
		};
		rec.onstop = () => {
			release();
			if (destroyed) return;
			const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' });
			if (!blob.size) {
				phase = 'idle';
				error = $_('attachfiles.record_failed');
				return;
			}
			recording = { blob, url: URL.createObjectURL(blob) };
			phase = 'review';
		};
		rec.onerror = () => {
			release();
			phase = 'idle';
			error = $_('attachfiles.record_failed');
		};
		rec.start(1000);
		startedAt = performance.now();
		elapsed = 0;
		phase = 'recording';
		timer = setInterval(() => {
			elapsed = (performance.now() - startedAt) / 1000;
			if (elapsed >= VOICE_MAX_SECONDS) {
				note = $_('attachfiles.record_limit', { values: { max: maxMinutes } });
				stop();
			}
		}, 250);
	}

	function stop(): void {
		clearInterval(timer);
		timer = undefined;
		if (recorder && recorder.state !== 'inactive') recorder.stop();
		else release();
	}

	function attach(): void {
		if (!recording) return;
		const ext = voiceExt(recording.blob.type) ?? 'webm';
		const file = new File([recording.blob], `voice-note.${ext}`, {
			type: recording.blob.type.split(';')[0]
		});
		drop();
		phase = 'idle';
		onattach(file);
	}

	function discard(): void {
		drop();
		phase = 'idle';
		note = null;
	}

	function close(): void {
		stop();
		drop();
		onclose();
	}

	onDestroy(() => {
		destroyed = true;
		if (recorder && recorder.state !== 'inactive') recorder.stop();
		release();
		drop();
	});
</script>

<section
	class="flex flex-col gap-2 border-b border-border bg-muted/40 px-3 py-2.5 text-sm"
	aria-labelledby="{uid}-title"
	data-testid="voice-recorder"
>
	<div class="flex items-center gap-2">
		<MicIcon class="size-4 text-muted-foreground" aria-hidden="true" />
		<p id="{uid}-title" class="flex-1 font-medium">{$_('attachfiles.record_title')}</p>
		<button
			type="button"
			class="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
			aria-label={$_('attachfiles.record_close')}
			onclick={close}
		>
			<XIcon class="size-4" aria-hidden="true" />
		</button>
	</div>

	{#if phase === 'idle' || phase === 'asking'}
		<p class="text-xs text-muted-foreground">
			{$_('attachfiles.record_hint', { values: { max: maxMinutes } })}
		</p>
		<div>
			<Button size="sm" variant="outline" onclick={start} disabled={phase === 'asking'}>
				<CircleIcon class="size-3.5 fill-destructive text-destructive" aria-hidden="true" />
				{$_('attachfiles.record_start')}
			</Button>
		</div>
	{:else if phase === 'recording'}
		<div class="flex flex-wrap items-center gap-3">
			<span class="inline-flex items-center gap-1.5 font-medium text-destructive">
				<span class="size-2.5 animate-pulse rounded-full bg-destructive" aria-hidden="true"></span>
				{$_('attachfiles.recording')}
			</span>
			<span class="tabular-nums" dir="ltr" role="timer" data-testid="voice-timer">
				{$_('attachfiles.record_time', {
					values: { time: clock(elapsed), max: clock(VOICE_MAX_SECONDS) }
				})}
			</span>
			<Button size="sm" variant="outline" onclick={stop}>
				<SquareIcon class="size-3.5 fill-current" aria-hidden="true" />
				{$_('attachfiles.record_stop')}
			</Button>
		</div>
	{:else if phase === 'review' && recording}
		<audio
			class="h-9 w-full max-w-md"
			controls
			src={recording.url}
			aria-label={$_('attachfiles.record_preview')}
			data-testid="voice-preview"
		></audio>
		<div class="flex flex-wrap items-center gap-2">
			<Button size="sm" onclick={attach}>{$_('attachfiles.record_attach')}</Button>
			<Button size="sm" variant="outline" onclick={start}>
				<RotateIcon class="size-3.5" aria-hidden="true" />
				{$_('attachfiles.record_again')}
			</Button>
			<Button size="sm" variant="ghost" onclick={discard}>{$_('attachfiles.record_discard')}</Button
			>
		</div>
	{/if}

	<p class="text-xs text-muted-foreground" role="status">{note ?? ''}</p>
	{#if error}
		<p class="text-xs text-destructive" role="alert">{error}</p>
	{/if}
</section>
