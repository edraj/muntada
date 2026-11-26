<!--
  "Duplicate of…" (forum/duplicates.ts): the moderator picks the original thread and marks this
  one a duplicate of it. The search starts from the thread's own title and runs again when typing
  pauses (400 ms): words of the title or text, or a pasted thread link. It offers only other live
  threads, not duplicates themselves, in categories at least as open as this one (mayPointTo);
  only the latest search's answer shows. Confirming marks it (locked, the author told, logged).
  Props: thread, open (bindable), ondone? (after a mark).
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { pickText } from '$lib/format';
	import { findOriginals, markDuplicate } from '$lib/forum/duplicates';
	import { i18n } from '$lib/i18n';
	import { repliesSubpath } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		thread: Thread;
		open: boolean;
		ondone?: () => void;
	}

	let { thread, open = $bindable(), ondone }: Props = $props();

	const DELAY_MS = 400;
	const uid = $props.id();
	let text = $state(untrack(() => thread.body.title));
	let found = $state<Thread[]>([]);
	let searching = $state(false);
	let searched = $state(false);
	let picked = $state<string | null>(null);
	let busy = $state(false);
	let seq = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const keyOf = (t: Thread) => repliesSubpath(t.ref);
	const chosen = $derived(found.find((t) => keyOf(t) === picked) ?? null);
	const catName = (key: string) => {
		const c = forum.category(key);
		return (c && pickText(c.name, i18n.locale)) || key;
	};
	const tr = (key: string, values?: Record<string, string>) =>
		get(_)(key, values ? { values } : undefined);

	$effect(() => {
		if (!open) return;
		const q = text.trim();
		const mine = ++seq;
		if (timer) clearTimeout(timer);
		if (!q) {
			found = [];
			searching = false;
			searched = false;
			return;
		}
		searching = true;
		timer = setTimeout(async () => {
			timer = null;
			const ask = untrack(() => ({ scopes: [...session.access.scopes], dup: thread }));
			let list: Thread[] = [];
			try {
				list = await findOriginals(q, ask.dup, {
					scopes: ask.scopes,
					category: (k) => forum.category(k)
				});
			} catch (e) {
				console.warn('montada: the duplicate picker’s search failed', e);
			}
			if (mine !== seq) return;
			found = list;
			searching = false;
			searched = true;
			if (picked && !list.some((t) => keyOf(t) === picked)) picked = null;
		}, DELAY_MS);
	});

	onDestroy(() => {
		seq++;
		if (timer) clearTimeout(timer);
	});

	function detail(e: unknown): string {
		const type = (e as { type?: unknown })?.type;
		if (type === 'self') return tr('duplicates.err_self');
		if (type === 'wider') return tr('duplicates.err_wider');
		if (type === 'not_found') return tr('moderation.err_not_found');
		return e instanceof Error ? e.message : String(e);
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!chosen || busy) return;
		busy = true;
		try {
			await markDuplicate(thread, chosen);
			toast.success(tr('duplicates.marked_done'));
			open = false;
			ondone?.();
		} catch (err) {
			toast.error(tr('moderation.failed'), { description: detail(err) });
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		class="sm:max-w-lg"
		escapeKeydownBehavior={busy ? 'ignore' : 'close'}
		interactOutsideBehavior={busy ? 'ignore' : 'close'}
	>
		<form class="grid gap-4" onsubmit={submit} data-testid="duplicate-dialog">
			<Dialog.Header>
				<Dialog.Title>{$_('duplicates.dialog_title')}</Dialog.Title>
				<Dialog.Description>
					{$_('duplicates.dialog_desc', { values: { title: thread.body.title } })}
				</Dialog.Description>
			</Dialog.Header>

			<label class="grid gap-1.5 text-sm font-medium" for="dup-search-{uid}">
				{$_('duplicates.search_label')}
				<span class="relative block">
					<SearchIcon
						class="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
						aria-hidden="true"
					/>
					<Input
						id="dup-search-{uid}"
						bind:value={text}
						class="ps-8 font-normal"
						placeholder={$_('duplicates.search_placeholder')}
						autocomplete="off"
						dir="auto"
					/>
				</span>
			</label>

			<div class="grid gap-1.5" aria-live="polite">
				{#if searching && !found.length}
					<p class="text-sm text-muted-foreground">{$_('duplicates.searching')}</p>
				{:else if searched && !found.length}
					<p class="text-sm text-muted-foreground">{$_('duplicates.no_results')}</p>
				{/if}
				{#if found.length}
					<fieldset class="grid gap-1.5" aria-busy={searching}>
						<legend class="sr-only">{$_('duplicates.results')}</legend>
						{#each found as t (keyOf(t))}
							{@const key = keyOf(t)}
							<label
								class={cn(
									'flex cursor-pointer items-start gap-2.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted/60',
									picked === key && 'border-primary bg-primary/5'
								)}
								data-testid="duplicate-option"
							>
								<input
									type="radio"
									name="dup-original-{uid}"
									value={key}
									bind:group={picked}
									class="mt-1 accent-primary"
								/>
								<span class="flex min-w-0 flex-col">
									<bdi class="font-medium break-words text-foreground" dir="auto"
										>{t.body.title}</bdi
									>
									<span class="text-xs text-muted-foreground">
										{$_('duplicates.in_category', { values: { category: catName(t.category) } })}
									</span>
								</span>
							</label>
						{/each}
					</fieldset>
				{/if}
			</div>

			<Dialog.Footer>
				<Button variant="outline" type="button" disabled={busy} onclick={() => (open = false)}>
					{$_('common.cancel')}
				</Button>
				<Button type="submit" disabled={busy || !chosen} data-testid="duplicate-confirm">
					{$_('duplicates.confirm')}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
