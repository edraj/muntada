<!--
  The staff's saved replies (round 3, feature 10), as one dialog in three views:
  - pick (the start): a search over titles and texts, then the list; a reply's button inserts it,
    with {author} and {thread} filled in from `values` (asked at the moment of the pick), and
    closes the dialog. Enter in the search inserts the first match.
  - manage: the same list with Edit and Delete on each (Delete asks first, in place), and Add.
    Every staff member edits and deletes every entry (dmart lets them: mod_replies).
  - form: a reply's title and text (Markdown), new or being edited; Save returns to manage.
  On a pick, the focus goes to where the text went (`oninsert` puts it there) rather than back to
  the button that opened the dialog. Mounted by SavedRepliesButton on first use, so members never
  download it.
  Props: open ($bindable), values (PlaceholderValues, or a function giving them), oninsert(text).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import ArrowRightIcon from '@lucide/svelte/icons/arrow-right';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SearchIcon from '@lucide/svelte/icons/search';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Textarea } from '$lib/components/ui/textarea';
	import {
		addStaffReply,
		cachedStaffReplies,
		deleteStaffReply,
		editStaffReply,
		type StaffReply
	} from '$lib/forum/staffReplies';
	import { i18n } from '$lib/i18n';
	import {
		STAFF_REPLY_BODY_MAX,
		STAFF_REPLY_TITLE_MAX,
		checkStaffReply,
		fillPlaceholders,
		matchStaffReplies,
		sortStaffReplies,
		type PlaceholderValues
	} from '$lib/model/staffReplies';

	interface Props {
		open?: boolean;
		values: PlaceholderValues | (() => PlaceholderValues | Promise<PlaceholderValues>);
		oninsert: (text: string) => void;
	}

	let { open = $bindable(false), values, oninsert }: Props = $props();

	type View = 'pick' | 'manage' | 'form';
	let view = $state<View>('pick');
	let search = $state('');
	/** The entry the form edits; null for a new one. */
	let editing = $state<StaffReply | null>(null);
	let title = $state('');
	let body = $state('');
	let touched = $state(false);
	let busy = $state(false);
	/** The entry whose Delete waits for its confirmation. */
	let confirming = $state<string | null>(null);
	/** The text of the reply just picked, put in place once the dialog has closed. */
	let picked: string | null = null;
	let searchBox = $state<HTMLInputElement | null>(null);
	let titleBox = $state<HTMLInputElement | null>(null);

	const library = $derived(open ? cachedStaffReplies() : null);
	const sorted = $derived(sortStaffReplies(library?.data ?? [], i18n.locale));
	const shown = $derived(matchStaffReplies(sorted, search));
	const problem = $derived(touched ? checkStaffReply(title, body) : null);
	const ph = { values: { author: '{author}', thread: '{thread}' } };

	// each opening starts on the list, its search empty
	$effect(() => {
		if (!open) return;
		view = 'pick';
		search = '';
		confirming = null;
	});

	async function pick(r: StaffReply): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			const v = typeof values === 'function' ? await values() : values;
			picked = fillPlaceholders(r.body, v);
			open = false;
		} finally {
			busy = false;
		}
	}

	function onSearchKey(e: KeyboardEvent): void {
		if (e.key !== 'Enter' || e.isComposing || view !== 'pick') return;
		e.preventDefault();
		if (shown.length) void pick(shown[0]);
	}

	async function show(next: View): Promise<void> {
		view = next;
		confirming = null;
		await tick();
		if (next === 'form') titleBox?.focus();
		else searchBox?.focus();
	}

	function startForm(r: StaffReply | null): void {
		editing = r;
		title = r?.title ?? '';
		body = r?.body ?? '';
		touched = false;
		void show('form');
	}

	function problemText(p: NonNullable<ReturnType<typeof checkStaffReply>>): string {
		const max = p === 'title_long' ? STAFF_REPLY_TITLE_MAX : STAFF_REPLY_BODY_MAX;
		return $_(`savedreplies.err_${p}`, { values: { max } });
	}

	function failure(e: unknown): string | undefined {
		if (e instanceof Error && /^savedreplies\./.test(e.message)) return $_(e.message);
		return e instanceof Error ? e.message : undefined;
	}

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		touched = true;
		if (busy || checkStaffReply(title, body)) return;
		busy = true;
		try {
			if (editing) {
				await editStaffReply(editing.shortname, title, body);
				toast.success($_('savedreplies.edited'));
			} else {
				await addStaffReply(title, body);
				toast.success($_('savedreplies.added'));
			}
			editing = null;
			void show('manage');
		} catch (err) {
			toast.error($_('savedreplies.save_failed'), { description: failure(err) });
		} finally {
			busy = false;
		}
	}

	async function drop(r: StaffReply): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await deleteStaffReply(r.shortname);
			confirming = null;
			toast.success($_('savedreplies.deleted'));
			await tick();
			searchBox?.focus();
		} catch (err) {
			toast.error($_('savedreplies.delete_failed'), { description: failure(err) });
		} finally {
			busy = false;
		}
	}

	/** After a pick, the text goes in place (and the focus with it), not to the opening button. */
	function onCloseAutoFocus(e: Event): void {
		const text = picked;
		picked = null;
		if (text === null) return;
		e.preventDefault();
		oninsert(text);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		class="flex max-h-[min(42rem,calc(100dvh-2rem))] flex-col sm:max-w-xl"
		showCloseButton={false}
		escapeKeydownBehavior={busy ? 'ignore' : 'close'}
		interactOutsideBehavior={busy ? 'ignore' : 'close'}
		{onCloseAutoFocus}
		data-testid="saved-replies"
	>
		<Dialog.Header>
			<Dialog.Title>
				{view === 'form'
					? $_(editing ? 'savedreplies.form_edit' : 'savedreplies.form_new')
					: $_('savedreplies.title')}
			</Dialog.Title>
			<Dialog.Description>
				{view === 'pick'
					? $_('savedreplies.desc', ph)
					: view === 'manage'
						? $_('savedreplies.desc_manage')
						: $_('savedreplies.form_hint', ph)}
			</Dialog.Description>
		</Dialog.Header>

		{#if view === 'form'}
			<form class="flex min-h-0 flex-col gap-4" onsubmit={save} novalidate>
				<div class="grid gap-1.5">
					<Label for="saved-reply-title">{$_('savedreplies.form_title')}</Label>
					<Input
						id="saved-reply-title"
						bind:ref={titleBox}
						bind:value={title}
						maxlength={STAFF_REPLY_TITLE_MAX}
						dir="auto"
						aria-invalid={problem === 'title_empty' || problem === 'title_long'}
						data-testid="saved-reply-title"
					/>
				</div>
				<div class="grid min-h-0 gap-1.5">
					<div class="flex items-baseline justify-between gap-2">
						<Label for="saved-reply-body">{$_('savedreplies.form_body')}</Label>
						<span class="text-xs text-muted-foreground tabular-nums" aria-hidden="true">
							{$_('savedreplies.chars', {
								values: { n: body.trim().length, max: STAFF_REPLY_BODY_MAX }
							})}
						</span>
					</div>
					<Textarea
						id="saved-reply-body"
						bind:value={body}
						rows={8}
						maxlength={STAFF_REPLY_BODY_MAX}
						dir="auto"
						class="max-h-[40vh]"
						aria-invalid={problem === 'body_empty' || problem === 'body_long'}
						data-testid="saved-reply-body"
					/>
				</div>
				{#if problem}
					<p class="text-xs text-destructive" role="alert">{problemText(problem)}</p>
				{/if}
				<Dialog.Footer>
					<Button variant="outline" type="button" disabled={busy} onclick={() => show('manage')}>
						{$_('common.cancel')}
					</Button>
					<Button
						type="submit"
						disabled={busy}
						aria-busy={busy || undefined}
						data-testid="saved-reply-save"
					>
						{busy ? $_('savedreplies.saving') : $_('savedreplies.save')}
					</Button>
				</Dialog.Footer>
			</form>
		{:else}
			<div class="relative">
				<SearchIcon
					class="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden="true"
				/>
				<Input
					type="search"
					bind:ref={searchBox}
					bind:value={search}
					class="ps-8"
					dir="auto"
					aria-label={$_('savedreplies.search')}
					placeholder={$_('savedreplies.search_placeholder')}
					onkeydown={onSearchKey}
					data-testid="saved-replies-search"
				/>
			</div>

			<div class="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
				{#if library?.error && !library.data}
					<div class="flex flex-wrap items-center gap-2 py-2 text-sm text-destructive" role="alert">
						{$_('savedreplies.load_failed')}
						<Button variant="outline" size="sm" onclick={() => library?.refresh()}>
							{$_('common.retry')}
						</Button>
					</div>
				{:else if !library?.data}
					<div class="flex flex-col gap-2 py-1" aria-busy="true">
						<Skeleton class="h-12 w-full" />
						<Skeleton class="h-12 w-full" />
						<Skeleton class="h-12 w-2/3" />
					</div>
				{:else if sorted.length === 0}
					<div class="py-4 text-center text-sm text-muted-foreground">
						<p>{$_('savedreplies.empty')}</p>
						{#if view === 'pick'}<p>{$_('savedreplies.empty_hint')}</p>{/if}
					</div>
				{:else if shown.length === 0}
					<p class="py-4 text-center text-sm text-muted-foreground" dir="auto">
						{$_('savedreplies.no_match', { values: { query: search.trim() } })}
					</p>
				{:else}
					<p class="sr-only" aria-live="polite">
						{search.trim()
							? $_('savedreplies.matches', { values: { count: shown.length } })
							: $_('savedreplies.count', { values: { count: shown.length } })}
					</p>
					<ul
						class="m-0 flex list-none flex-col divide-y divide-border p-0"
						aria-label={$_('savedreplies.list')}
						data-testid="saved-replies-list"
					>
						{#each shown as r (r.shortname)}
							<li class="py-1" data-testid="saved-reply">
								{#if view === 'pick'}
									<button
										type="button"
										class="flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-start outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
										disabled={busy}
										aria-label={$_('savedreplies.insert', { values: { title: r.title } })}
										onclick={() => pick(r)}
									>
										<span class="font-medium break-words" dir="auto">{r.title}</span>
										<span
											class="line-clamp-2 text-xs break-words whitespace-pre-line text-muted-foreground"
											dir="auto">{r.body}</span
										>
									</button>
								{:else if confirming === r.shortname}
									<div class="flex flex-col gap-2 rounded-md bg-destructive/10 px-2 py-2">
										<p class="text-sm break-words" dir="auto">
											{$_('savedreplies.delete_confirm', { values: { title: r.title } })}
										</p>
										<div class="flex flex-wrap gap-2">
											<Button
												size="sm"
												variant="destructive"
												disabled={busy}
												aria-busy={busy || undefined}
												onclick={() => drop(r)}
												data-testid="saved-reply-delete-confirm"
											>
												{$_('common.delete')}
											</Button>
											<Button
												size="sm"
												variant="outline"
												disabled={busy}
												onclick={() => (confirming = null)}
											>
												{$_('common.cancel')}
											</Button>
										</div>
									</div>
								{:else}
									<div class="flex items-start gap-1 px-2 py-1.5">
										<div class="flex min-w-0 flex-1 flex-col gap-0.5">
											<span class="font-medium break-words" dir="auto">{r.title}</span>
											<span
												class="line-clamp-2 text-xs break-words whitespace-pre-line text-muted-foreground"
												dir="auto">{r.body}</span
											>
										</div>
										<Button
											variant="ghost"
											size="icon-sm"
											disabled={busy}
											aria-label={$_('savedreplies.edit', { values: { title: r.title } })}
											title={$_('common.edit')}
											onclick={() => startForm(r)}
											data-testid="saved-reply-edit"
										>
											<PencilIcon aria-hidden="true" />
										</Button>
										<Button
											variant="ghost"
											size="icon-sm"
											disabled={busy}
											aria-label={$_('savedreplies.delete', { values: { title: r.title } })}
											title={$_('common.delete')}
											onclick={() => (confirming = r.shortname)}
											data-testid="saved-reply-delete"
										>
											<Trash2Icon aria-hidden="true" />
										</Button>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<Dialog.Footer class="sm:justify-between">
				{#if view === 'pick'}
					<Button
						variant="outline"
						onclick={() => show('manage')}
						disabled={busy}
						data-testid="saved-replies-manage"
					>
						<PencilIcon aria-hidden="true" />
						{$_('savedreplies.manage')}
					</Button>
					<Button variant="ghost" onclick={() => (open = false)} disabled={busy}>
						{$_('common.close')}
					</Button>
				{:else}
					<Button variant="outline" onclick={() => show('pick')} disabled={busy}>
						{#if i18n.dir === 'rtl'}
							<ArrowRightIcon aria-hidden="true" />
						{:else}
							<ArrowLeftIcon aria-hidden="true" />
						{/if}
						{$_('savedreplies.back')}
					</Button>
					<Button onclick={() => startForm(null)} disabled={busy} data-testid="saved-reply-add">
						<PlusIcon aria-hidden="true" />
						{$_('savedreplies.add')}
					</Button>
				{/if}
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
