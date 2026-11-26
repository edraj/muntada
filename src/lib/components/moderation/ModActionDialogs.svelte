<!--
  The member moderation dialogs (feature 7), one component for the three places that offer them
  (a member's moderation panel, a post's moderator menu, the admin users page): Warn (staff), and
  Suspend and Lift suspension (admins: only they may change an account's roles). Open one with
  `warn(who, post?)`, `suspend(who, post?)` or `lift(who)`; `who` is { shortname, displayname },
  `post` the post the action is about (its place and title, for the notice and the log).
  Each dialog mounts on first use. Props: ondone?(action, shortname) (after a success, so the page
  can read the account again).
  The reason field has the staff's Saved replies button (round 3): the picked reply goes in at
  the caret, cut to the field's limit, {author} filled with the member's display name and
  {thread} with the title of the thread the post is in (`post.thread`, else `post.title`); a
  warning or suspension about no post leaves {thread} as written.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Textarea } from '$lib/components/ui/textarea';
	import { DmartError } from '$lib/dmart/client';
	import { formatDateTime } from '$lib/format';
	import { FOREIGN_ROLES, NOT_FOUND, RECORD_MISSING, SELF, SUSPENDED } from '$lib/forum/accounts';
	import {
		DURATIONS,
		REASON_MAX,
		liftSuspension,
		suspendMember,
		untilFrom,
		warnMember,
		type Duration
	} from '$lib/forum/suspensions';
	import { i18n } from '$lib/i18n';
	import type { PostRef } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { tick } from 'svelte';
	import { insertAt } from '$lib/model/staffReplies';
	import SavedRepliesButton from './SavedRepliesButton.svelte';

	type Who = { shortname: string; displayname: string };
	/** The post an action is about: its place, its title, and its thread's title (a reply's). */
	type About = { ref: PostRef; title: string; thread?: string } | null;
	type Kind = 'warn' | 'suspend' | 'lift';

	let { ondone }: { ondone?: (action: Kind, user: string) => void } = $props();

	let kind = $state<Kind | null>(null);
	let open = $state(false);
	let who = $state<Who | null>(null);
	let about = $state<About>(null);
	let reason = $state('');
	let choice = $state<Duration | 'date'>(1);
	let date = $state('');
	let busy = $state(false);
	let touched = $state(false);
	let reasonBox = $state<HTMLTextAreaElement | null>(null);

	const name = $derived(who?.displayname || who?.shortname || '');
	const known = () => (forum.settings?.custom_roles ?? []).map((r) => r.key);
	const notificationsOff = $derived(forum.settings?.features.notifications === false);
	const until = $derived(choice === 'date' ? untilFrom(date) : untilFrom(choice));
	const reasonBad = $derived(!reason.trim());

	function start(k: Kind, w: Who, post?: About): void {
		kind = k;
		who = w;
		about = post ?? null;
		reason = '';
		choice = 1;
		date = '';
		touched = false;
		open = true;
	}
	export function warn(w: Who, post?: About): void {
		start('warn', w, post);
	}
	export function suspend(w: Who, post?: About): void {
		start('suspend', w, post);
	}
	export function lift(w: Who): void {
		start('lift', w);
	}

	function failure(e: unknown): string {
		if (e instanceof DmartError && e.type === SELF) return $_('suspensions.err_self');
		if (e instanceof DmartError && e.type === FOREIGN_ROLES) return $_('suspensions.err_foreign');
		if (e instanceof DmartError && e.type === NOT_FOUND) return $_('suspensions.err_not_found');
		if (e instanceof DmartError && e.type === SUSPENDED) return $_('suspensions.err_suspended');
		if (e instanceof DmartError && e.type === RECORD_MISSING)
			return $_('suspensions.err_record_missing');
		if (e instanceof Error && /^suspensions\./.test(e.message)) return $_(e.message);
		return e instanceof Error ? e.message : String(e);
	}

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		touched = true;
		const w = who;
		const k = kind;
		if (!w || !k || busy) return;
		if (k !== 'lift' && reasonBad) return;
		if (k === 'suspend' && !until) return;
		busy = true;
		try {
			if (k === 'warn') {
				await warnMember(w.shortname, reason, about);
				toast.success($_('suspensions.warn_done', { values: { name } }));
			} else if (k === 'suspend') {
				await suspendMember(w.shortname, until!, reason, known(), about);
				toast.success(
					$_('suspensions.suspend_done', {
						values: { name, date: formatDateTime(new Date(until!), i18n.locale) }
					})
				);
			} else {
				await liftSuspension(w.shortname, known());
				toast.success($_('suspensions.lift_done', { values: { name } }));
			}
			open = false;
			ondone?.(k, w.shortname);
		} catch (err) {
			toast.error($_('suspensions.failed'), { description: failure(err) });
		} finally {
			busy = false;
		}
	}

	/** A saved reply put in the reason at the caret, cut to REASON_MAX (the caret after it). */
	async function insertReason(text: string): Promise<void> {
		const box = reasonBox;
		const at = box
			? { start: box.selectionStart, end: box.selectionEnd }
			: { start: reason.length, end: reason.length };
		const next = insertAt(reason, at.start, at.end, text, REASON_MAX);
		if (next.value.length - (reason.length - (at.end - at.start)) < text.length)
			toast.info($_('savedreplies.clipped', { values: { max: REASON_MAX } }));
		reason = next.value;
		await tick();
		reasonBox?.focus();
		reasonBox?.setSelectionRange(next.caret, next.caret);
	}

	/** Tomorrow, as the date field's lower bound (`YYYY-MM-DD`, the admin's own day). */
	const tomorrow = () => {
		const d = new Date(Date.now() + 86_400_000);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	};
</script>

{#if kind}
	<Dialog.Root bind:open>
		<Dialog.Content
			showCloseButton={false}
			escapeKeydownBehavior={busy ? 'ignore' : 'close'}
			interactOutsideBehavior={busy ? 'ignore' : 'close'}
		>
			<form class="grid gap-4" onsubmit={submit} novalidate data-testid="mod-action-dialog">
				<Dialog.Header>
					<Dialog.Title>
						{$_(
							kind === 'warn'
								? 'suspensions.warn_title'
								: kind === 'suspend'
									? 'suspensions.suspend_title'
									: 'suspensions.lift_title',
							{ values: { name } }
						)}
					</Dialog.Title>
					<Dialog.Description>
						{$_(
							kind === 'warn'
								? 'suspensions.warn_desc'
								: kind === 'suspend'
									? 'suspensions.suspend_desc'
									: 'suspensions.lift_desc',
							{ values: { name } }
						)}
					</Dialog.Description>
				</Dialog.Header>

				{#if kind === 'warn' && notificationsOff}
					<p class="text-sm text-muted-foreground">
						{$_('suspensions.warn_notifications_off', { values: { name } })}
					</p>
				{/if}

				{#if kind === 'suspend'}
					<fieldset class="grid gap-2">
						<legend class="mb-1 text-sm font-medium">{$_('suspensions.suspend_for')}</legend>
						{#each DURATIONS as d (d)}
							<label class="flex items-center gap-2 text-sm">
								<input type="radio" name="suspend-for" value={d} bind:group={choice} />
								{$_(`suspensions.days_${d}`)}
							</label>
						{/each}
						<label class="flex items-center gap-2 text-sm">
							<input type="radio" name="suspend-for" value="date" bind:group={choice} />
							{$_('suspensions.until_date')}
						</label>
						{#if choice === 'date'}
							<div class="grid gap-1.5 ps-6">
								<Label for="suspend-until">{$_('suspensions.until_label')}</Label>
								<Input
									id="suspend-until"
									type="date"
									min={tomorrow()}
									bind:value={date}
									class="max-w-48"
									aria-invalid={touched && !until}
									data-testid="suspend-until"
								/>
								{#if touched && !until}
									<p class="text-xs text-destructive">{$_('suspensions.until_invalid')}</p>
								{/if}
							</div>
						{/if}
					</fieldset>
					<p class="text-xs text-muted-foreground">{$_('suspensions.suspend_expiry_note')}</p>
				{/if}

				{#if kind !== 'lift'}
					<div class="grid gap-1.5">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<Label for="mod-action-reason">{$_('suspensions.reason')}</Label>
							<SavedRepliesButton
								values={{
									author: who?.displayname || who?.shortname || null,
									thread: about ? about.thread || about.title : null
								}}
								oninsert={(text) => void insertReason(text)}
								disabled={busy}
							/>
						</div>
						<Textarea
							id="mod-action-reason"
							bind:ref={reasonBox}
							bind:value={reason}
							rows={3}
							maxlength={REASON_MAX}
							dir="auto"
							required
							placeholder={$_('suspensions.reason_placeholder')}
							aria-invalid={touched && reasonBad}
							data-testid="mod-action-reason"
						/>
						{#if touched && reasonBad}
							<p class="text-xs text-destructive">{$_('suspensions.reason_required')}</p>
						{/if}
					</div>
				{/if}

				<Dialog.Footer>
					<Button variant="outline" type="button" disabled={busy} onclick={() => (open = false)}>
						{$_('common.cancel')}
					</Button>
					<Button
						type="submit"
						variant={kind === 'lift' ? 'default' : 'destructive'}
						disabled={busy}
						aria-busy={busy || undefined}
						data-testid="mod-action-submit"
					>
						{$_(
							kind === 'warn'
								? 'suspensions.warn_submit'
								: kind === 'suspend'
									? 'suspensions.suspend_submit'
									: 'suspensions.lift_submit'
						)}
					</Button>
				</Dialog.Footer>
			</form>
		</Dialog.Content>
	</Dialog.Root>
{/if}
