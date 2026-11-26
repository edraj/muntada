<!--
  Admin › Users › Invite links (round 2): make a link that lets up to N people sign up (1–100,
  ending in 1, 7 or 30 days, or never), copy it, revoke it; the list shows each link's start, its
  uses against its maximum, when it ends, who made it and what it is good for now. Two lines say
  whether the links work under the forum's sign-up mode, and who enforces them: the server (the
  montada_signup plugin) or the sign-up page alone. Until "Update forum" has added invites, the
  update hint shows instead.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import BanIcon from '@lucide/svelte/icons/ban';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import InfoIcon from '@lucide/svelte/icons/info';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import ShieldAlertIcon from '@lucide/svelte/icons/shield-alert';
	import TicketIcon from '@lucide/svelte/icons/ticket';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import * as Table from '$lib/components/ui/table';
	import { getConfig } from '$lib/config';
	import { formatNumber } from '$lib/format';
	import {
		INVITES_PAGE,
		cachedInvitesState,
		createInvite,
		listInvites,
		revokeInvite
	} from '$lib/forum/admin/invitesAdmin';
	import { signupEnforcement } from '$lib/forum/admin/plugins';
	import { i18n } from '$lib/i18n';
	import {
		DEFAULT_EXPIRY,
		INVITE_EXPIRIES,
		INVITE_USES_MAX,
		inviteLink,
		inviteState,
		validMaxUses,
		type Invite,
		type InviteExpiry,
		type InviteState
	} from '$lib/model/invites';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';

	const invitesState = $derived(cachedInvitesState());
	const ready = $derived(invitesState.data === 'ready');
	const mode = $derived(forum.settings?.access.signup ?? null);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const when = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
			dateStyle: 'medium',
			timeStyle: 'short'
		})
	);
	const linkOf = (code: string) => inviteLink(location.origin, href('/register'), code);

	/* ------------------------------------------------------------ enforcement */

	let enforcement = $state<'server' | 'page' | null | 'loading'>('loading');
	$effect(() => {
		let gone = false;
		signupEnforcement(getConfig().space).then(
			(e) => {
				if (!gone) enforcement = e;
			},
			() => {
				if (!gone) enforcement = null;
			}
		);
		return () => {
			gone = true;
		};
	});

	/* ------------------------------------------------------------ list */

	let items = $state.raw<Invite[]>([]);
	let total = $state(0);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let request = 0;
	/** "Now" for the states, moved on with each load (a link expires while the page is open). */
	let now = $state(Date.now());

	async function load(reset: boolean): Promise<void> {
		const mine = ++request;
		loading = true;
		loadError = null;
		try {
			const page = await listInvites({ offset: reset ? 0 : items.length, limit: INVITES_PAGE });
			if (mine !== request) return;
			now = Date.now();
			const seen = new Set(reset ? [] : items.map((i) => i.code));
			items = reset ? page.items : [...items, ...page.items.filter((i) => !seen.has(i.code))];
			total = page.total;
		} catch (e) {
			if (mine === request) loadError = e instanceof Error ? e.message : String(e);
		} finally {
			if (mine === request) loading = false;
		}
	}

	$effect(() => {
		if (ready) void load(true);
	});

	const stateOf = (i: Invite): InviteState => inviteState(i, i.uses.length, now);
	const STATUS_VARIANT: Record<InviteState, 'secondary' | 'outline' | 'destructive'> = {
		valid: 'secondary',
		expired: 'outline',
		used_up: 'outline',
		revoked: 'destructive'
	};

	/* ------------------------------------------------------------ create */

	/** A number input: a number, or null while it is empty or not a number. */
	let uses = $state<number | null>(1);
	let expiry = $state<InviteExpiry>(DEFAULT_EXPIRY);
	let tried = $state(false);
	let creating = $state(false);
	let createError = $state<string | null>(null);
	let created = $state<string | null>(null);
	const usesBad = $derived(!validMaxUses(uses));
	const expiryKey = (e: InviteExpiry) => `invitesadmin.expiry_${e ?? 'never'}`;

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		tried = true;
		if (usesBad || uses === null || creating) return;
		creating = true;
		createError = null;
		try {
			const code = await createInvite(uses, expiry);
			created = linkOf(code);
			tried = false;
			void load(true);
		} catch (err) {
			createError = err instanceof Error ? err.message : String(err);
		} finally {
			creating = false;
		}
	}

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			toast.success($_('invitesadmin.copied'));
		} catch {
			toast.error($_('invitesadmin.copy_failed'), { description: text });
		}
	}

	/* ------------------------------------------------------------ revoke */

	let revoking = $state<Invite | null>(null);
	let revokeOpen = $state(false);
	let busy = $state<string | null>(null);

	function askRevoke(i: Invite) {
		revoking = i;
		revokeOpen = true;
	}

	async function confirmRevoke() {
		const i = revoking;
		if (!i) return;
		revokeOpen = false;
		busy = i.code;
		try {
			await revokeInvite(i);
			items = items.map((x) => (x.code === i.code ? { ...x, revoked: true } : x));
			toast.success($_('invitesadmin.revoked_done'));
		} catch (e) {
			toast.error($_('invitesadmin.revoke_failed'), {
				description: e instanceof Error ? e.message : String(e)
			});
		} finally {
			busy = null;
		}
	}

	const short = (code: string) => `${code.slice(0, 6)}…`;
</script>

<div class="flex flex-col gap-6">
	<div class="flex flex-col gap-2">
		<a
			href={href('/admin/users')}
			class="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('invitesadmin.back')}
		</a>
		<h1 class="text-2xl font-semibold tracking-tight">{$_('invitesadmin.title')}</h1>
		<p class="text-sm text-muted-foreground">{$_('invitesadmin.subtitle')}</p>
	</div>

	{#if invitesState.data === 'needs_update'}
		<MemberTagsUpdateHint text={$_('invitesadmin.needs_update')} />
	{:else if !ready}
		<Skeleton class="h-24 w-full rounded-xl" />
	{:else}
		<div class="flex flex-col gap-2 text-sm" data-testid="invites-status">
			{#if mode}
				<p class="flex items-start gap-2 text-foreground" data-testid="invites-mode">
					<InfoIcon class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
					<span>
						{$_(`invitesadmin.mode_${mode}`)}
						{#if mode !== 'invite'}
							<a
								href={href('/admin/settings')}
								class="text-primary underline-offset-4 hover:underline"
							>
								{$_('invitesadmin.mode_change')}
							</a>
						{/if}
					</span>
				</p>
			{/if}
			{#if enforcement === 'loading'}
				<Skeleton class="h-5 w-2/3" />
			{:else}
				<p
					class="flex items-start gap-2 text-muted-foreground"
					data-testid="invites-enforcement"
					data-enforcement={enforcement ?? 'unknown'}
				>
					{#if enforcement === 'server'}
						<ShieldCheckIcon class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
					{:else}
						<ShieldAlertIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
					{/if}
					<span>{$_(`invitesadmin.enforced_${enforcement ?? 'unknown'}`)}</span>
				</p>
			{/if}
		</div>

		<Card.Root>
			<Card.Header>
				<Card.Title>{$_('invitesadmin.create_title')}</Card.Title>
			</Card.Header>
			<Card.Content class="flex flex-col gap-4">
				<form
					class="grid gap-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,14rem)_auto] sm:items-start"
					onsubmit={submit}
					novalidate
				>
					<div class="grid gap-1.5">
						<Label for="invite-uses">{$_('invitesadmin.uses_label')}</Label>
						<Input
							id="invite-uses"
							type="number"
							inputmode="numeric"
							min={1}
							max={INVITE_USES_MAX}
							step={1}
							bind:value={uses}
							dir="ltr"
							aria-invalid={(tried && usesBad) || undefined}
							aria-describedby="invite-uses-hint"
							data-testid="invite-uses"
						/>
						<p
							id="invite-uses-hint"
							class={tried && usesBad
								? 'text-xs text-destructive'
								: 'text-xs text-muted-foreground'}
						>
							{$_(tried && usesBad ? 'invitesadmin.err_uses' : 'invitesadmin.uses_hint', {
								values: { max: num(INVITE_USES_MAX) }
							})}
						</p>
					</div>
					<div class="grid gap-1.5">
						<Label for="invite-expiry">{$_('invitesadmin.expiry_label')}</Label>
						<select
							id="invite-expiry"
							bind:value={expiry}
							class="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm dark:bg-input/30"
							data-testid="invite-expiry"
						>
							{#each INVITE_EXPIRIES as e (e ?? 'never')}
								<option value={e}>{$_(expiryKey(e))}</option>
							{/each}
						</select>
					</div>
					<Button
						type="submit"
						class="sm:mt-6 sm:justify-self-start"
						disabled={creating}
						aria-busy={creating}
						data-testid="invite-create"
					>
						<TicketIcon />
						{creating ? $_('invitesadmin.creating') : $_('invitesadmin.create')}
					</Button>
				</form>
				{#if createError}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<p>{$_('invitesadmin.create_failed')}</p>
						<p class="mt-1 text-xs break-words opacity-80">{createError}</p>
					</div>
				{/if}
				{#if created}
					<div class="flex flex-col gap-2 rounded-lg bg-muted p-3" data-testid="invite-created">
						<p class="text-sm text-foreground" role="status">{$_('invitesadmin.created')}</p>
						<div class="flex flex-col gap-2 sm:flex-row">
							<Input
								readonly
								value={created}
								dir="ltr"
								class="font-mono text-xs"
								aria-label={$_('invitesadmin.col_code')}
								onfocus={(e) => (e.currentTarget as HTMLInputElement).select()}
								data-testid="invite-created-link"
							/>
							<Button variant="outline" onclick={() => created && copy(created)}>
								<CopyIcon />
								{$_('invitesadmin.copy')}
							</Button>
						</div>
					</div>
				{/if}
			</Card.Content>
		</Card.Root>

		<section class="flex flex-col gap-3" aria-labelledby="invites-list-title">
			<h2 id="invites-list-title" class="text-lg font-semibold">
				{$_('invitesadmin.list_title')}
			</h2>
			{#if loadError && items.length === 0}
				<div
					role="alert"
					class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
				>
					<span>
						{$_('invitesadmin.error_load')} <span class="opacity-80">{loadError}</span>
					</span>
					<Button variant="outline" size="sm" onclick={() => load(true)}>
						{$_('common.retry')}
					</Button>
				</div>
			{:else if loading && items.length === 0}
				<div class="flex flex-col gap-2" aria-busy="true">
					{#each [0, 1, 2] as i (i)}
						<Skeleton class="h-12 w-full" />
					{/each}
				</div>
			{:else if items.length === 0}
				<EmptyState icon={TicketIcon} title={$_('invitesadmin.empty')} />
			{:else}
				<div class="rounded-xl border border-border">
					<Table.Root data-testid="invites-table">
						<Table.Header>
							<Table.Row>
								<Table.Head class="text-start">{$_('invitesadmin.col_code')}</Table.Head>
								<Table.Head class="text-start">{$_('invitesadmin.col_uses')}</Table.Head>
								<Table.Head class="text-start">{$_('invitesadmin.col_expires')}</Table.Head>
								<Table.Head class="text-start">{$_('invitesadmin.col_creator')}</Table.Head>
								<Table.Head class="text-start">{$_('invitesadmin.col_status')}</Table.Head>
								<Table.Head class="text-end">
									<span class="sr-only">{$_('invitesadmin.col_actions')}</span>
								</Table.Head>
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{#each items as i (i.code)}
								{@const st = stateOf(i)}
								<Table.Row data-testid="invite-row" data-code={i.code} data-state={st}>
									<Table.Cell>
										<code class="font-mono text-xs" dir="ltr">{short(i.code)}</code>
									</Table.Cell>
									<Table.Cell class="tabular-nums">
										<span
											title={i.uses.length
												? $_('invitesadmin.used_by', { values: { names: i.uses.join(', ') } })
												: undefined}
											data-testid="invite-uses-count"
										>
											{$_('invitesadmin.uses_count', {
												values: { n: num(i.uses.length), max: num(i.maxUses) }
											})}
										</span>
									</Table.Cell>
									<Table.Cell class="whitespace-nowrap text-muted-foreground">
										{i.expiresAt === null
											? $_('invitesadmin.never')
											: when.format(new Date(i.expiresAt))}
									</Table.Cell>
									<Table.Cell>
										{#if i.creator}
											<a
												href={href(userUrl(i.creator) as `/${string}`)}
												class="text-foreground underline-offset-4 hover:underline"
												dir="auto">{i.creator}</a
											>
										{/if}
									</Table.Cell>
									<Table.Cell>
										<Badge variant={STATUS_VARIANT[st]} data-testid="invite-status">
											{$_(`invitesadmin.status_${st}`)}
										</Badge>
									</Table.Cell>
									<Table.Cell class="text-end">
										<div class="flex items-center justify-end gap-1">
											{#if st === 'valid'}
												<Button
													variant="ghost"
													size="icon-sm"
													aria-label={$_('invitesadmin.copy_for', {
														values: { code: short(i.code) }
													})}
													title={$_('invitesadmin.copy')}
													onclick={() => copy(linkOf(i.code))}
													data-testid="invite-copy"
												>
													<CopyIcon />
												</Button>
											{/if}
											{#if !i.revoked}
												<Button
													variant="ghost"
													size="icon-sm"
													aria-label={$_('invitesadmin.revoke_for', {
														values: { code: short(i.code) }
													})}
													title={$_('invitesadmin.revoke')}
													disabled={busy !== null}
													onclick={() => askRevoke(i)}
													data-testid="invite-revoke"
												>
													<BanIcon />
												</Button>
											{/if}
										</div>
									</Table.Cell>
								</Table.Row>
							{/each}
						</Table.Body>
					</Table.Root>
				</div>
				<div
					class="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground"
				>
					<span class="tabular-nums">
						{$_('invitesadmin.count', {
							values: { shown: num(items.length), total: num(Math.max(total, items.length)) }
						})}
					</span>
					{#if items.length < total}
						<Button variant="outline" size="sm" disabled={loading} onclick={() => load(false)}>
							{$_('invitesadmin.load_more')}
						</Button>
					{/if}
				</div>
			{/if}
		</section>
	{/if}
</div>

<Dialog.Root bind:open={revokeOpen}>
	<Dialog.Content showCloseButton={false}>
		<Dialog.Header>
			<Dialog.Title>{$_('invitesadmin.revoke_title')}</Dialog.Title>
			<Dialog.Description>{$_('invitesadmin.revoke_body')}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (revokeOpen = false)}>{$_('common.cancel')}</Button>
			<Button variant="destructive" onclick={confirmRevoke} data-testid="invite-revoke-confirm">
				{$_('invitesadmin.revoke_confirm')}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
