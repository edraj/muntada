<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import MessagesSquareIcon from '@lucide/svelte/icons/messages-square';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import UserRoundXIcon from '@lucide/svelte/icons/user-round-x';
	import ActivityCalendar from '$lib/components/forum/ActivityCalendar.svelte';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import MutesPanel from '$lib/components/forum/MutesPanel.svelte';
	import YourDataCard from '$lib/components/forum/YourDataCard.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Switch } from '$lib/components/ui/switch';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import * as Tabs from '$lib/components/ui/tabs';
	import { Textarea } from '$lib/components/ui/textarea';
	import { formatNumber, formatRelative } from '$lib/format';
	import { AVATAR_EDGE, downscaleImage, isAvatarPicture } from '$lib/forum/media';
	import { qaSchemas } from '$lib/forum/qaCounts';
	import { primeRanks } from '$lib/forum/ranks';
	import { SIGNATURE_MAX, setOwnAvatar, updateOwnProfile } from '$lib/forum/profiles';
	import { threadTitles } from '$lib/forum/threads';
	import { profileCard, recentByUser } from '$lib/forum/userPosts';
	import { i18n } from '$lib/i18n';
	import {
		excerpt,
		extractMentions,
		mentionParts,
		renderMarkdown,
		renderSignature
	} from '$lib/markdown';
	import { profilePath, repliesSubpath, threadUrl, userUrl } from '$lib/model/paths';
	import { parsePostSubpath } from '$lib/model/paths';
	import { ranksShown } from '$lib/model/ranks';
	import type { Locale, Profile, Reply } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { richBlocks } from '$lib/rich/placeholders';
	import { useSeo } from '$lib/seo/page.svelte';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';

	const user = $derived(page.params.user ?? '');
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const isMe = $derived(!!session.user && session.user.shortname === user);
	// Ignore (quick wins §3): a member ignores someone else from their profile, never themselves.
	const canIgnore = $derived(session.isMember && !!session.user && !isMe && !mutes.refused);
	const ignoring = $derived(mutes.ignores(user));
	let ignoreBusy = $state(false);
	async function toggleIgnore(name: string): Promise<void> {
		if (ignoreBusy || mutes.list === undefined) return;
		ignoreBusy = true;
		try {
			await mutes.setIgnored(user, !ignoring, name);
		} finally {
			ignoreBusy = false;
		}
	}

	// Live profile edits (/profiles/<user>) refresh it.
	const profileQ = $derived.by(() => {
		const u = user;
		return u ? cached(`profilecard:${u}`, [profilePath(u)], () => profileCard(u)) : null;
	});
	const profile = $derived(profileQ?.data?.profile ?? null);
	const since = $derived(profileQ?.data?.since ?? null);
	const postsQ = $derived.by(() => {
		const u = user;
		const sc = scopes;
		if (!u || !sc.length) return null;
		return cached(`userposts:${u}:${scopeKey}`, [...sc], async () => {
			const r = await recentByUser(u, sc);
			const titles = r.replies.length
				? await threadTitles(r.replies.map((x) => x.thread))
				: new Map<string, string>();
			return { ...r, titles };
		});
	});

	// Earned ranks: while they are on, the member's points (their post count and accepted answers,
	// one read each per scope; primeRanks skips a member read in the last minutes).
	const rankSchemas = $derived(
		ranksShown(forum.settings?.ranks) ? qaSchemas(forum.settings) : null
	);
	$effect.pre(() => {
		const u = user;
		const sc = scopes;
		const schemas = rankSchemas;
		if (u && schemas) untrack(() => primeRanks([u], sc, schemas, session.user?.shortname ?? null));
	});

	const name = $derived(profile?.displayname || user);
	// the page's head ($lib/seo): the member's name
	useSeo(() => ({ kind: 'profile', path: userUrl(user), name }));
	const signaturesOn = $derived(forum.settings?.features.signatures !== false);
	const bioHtml = $derived(profile?.bio ? renderMarkdown(profile.bio) : '');
	const dateFmt = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', { dateStyle: 'long' })
	);
	const link = (p: string) => href(p as `/${string}`);
	/** A reply's excerpt, its @mentions (outside code) as profile links. */
	const excerptParts = (r: Reply) =>
		mentionParts(excerpt(r.body.body, 160), new Set(extractMentions(r.body.body)));
	let bioEl = $state<HTMLElement | null>(null);
	let repliesEl = $state<HTMLElement | null>(null);

	// ── Own profile editing
	let tab = $state('threads');
	let editing = $state(false);
	let saving = $state(false);
	let form = $state<{
		displayname: string;
		bio: string;
		signature: string;
		locale: '' | Locale;
		showOnline: boolean;
	}>({
		displayname: '',
		bio: '',
		signature: '',
		locale: '',
		showOnline: true
	});
	const signaturePreview = $derived(renderSignature(form.signature));
	let avatarFile = $state<File | null>(null);
	let avatarError = $state('');

	function startEdit(p: Profile) {
		form = {
			displayname: p.displayname,
			bio: p.bio,
			signature: p.signature,
			locale: p.locale ?? '',
			showOnline: p.show_online
		};
		avatarFile = null;
		avatarError = '';
		editing = true;
	}

	// the pick a slow shrink belongs to: a newer pick wins over an older one still shrinking
	let avatarPick = 0;
	/** The pick being shrunk: Save waits for it, so a photo picked just before is not left out. */
	let avatarShrink: Promise<void> = Promise.resolve();
	function pickAvatar(e: Event) {
		avatarShrink = takeAvatar(e);
	}
	async function takeAvatar(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const picked = input.files?.[0] ?? null;
		const pick = ++avatarPick;
		avatarError = '';
		avatarFile = null;
		if (!picked) return;
		const maxMb = forum.settings?.features.max_attachment_mb ?? 5;
		// shrunk before the size check: a large phone photo fits once it is avatar-sized
		const file = isAvatarPicture(picked) ? await downscaleImage(picked, AVATAR_EDGE) : picked;
		if (pick !== avatarPick) return;
		if (!isAvatarPicture(file)) {
			avatarError = $_('front.avatar_not_image');
			input.value = '';
		} else if (file.size > maxMb * 1024 * 1024) {
			avatarError = $_('front.avatar_too_large', {
				values: { mb: formatNumber(maxMb, i18n.locale) }
			});
			input.value = '';
		} else {
			avatarFile = file;
		}
	}

	async function save(e: SubmitEvent, p: Profile) {
		e.preventDefault();
		if (saving) return;
		const changes: Partial<
			Pick<Profile, 'displayname' | 'bio' | 'signature' | 'locale' | 'show_online'>
		> = {};
		const displayname = form.displayname.trim();
		if (displayname && displayname !== p.displayname) changes.displayname = displayname;
		if (form.bio !== p.bio) changes.bio = form.bio;
		// a hidden field (signatures off) is left as it is
		if (signaturesOn && form.signature !== p.signature) changes.signature = form.signature;
		const locale = form.locale === '' ? null : form.locale;
		if (locale !== p.locale) changes.locale = locale;
		if (form.showOnline !== p.show_online) changes.show_online = form.showOnline;
		// a profile wiped for an account delete that did not happen comes back with any save
		const revive = p.deleted === true;
		saving = true;
		try {
			await avatarShrink;
			if (Object.keys(changes).length || revive) {
				await updateOwnProfile(user, changes, { revive });
				// Stored: hiding takes effect now (the heartbeat reacts to session.profile), even if
				// the avatar upload or the refetch below fails.
				if (session.profile?.shortname === user)
					session.profile = { ...session.profile, ...changes };
			}
			if (avatarFile) await setOwnAvatar(user, avatarFile); // shrunk when picked
			const fresh = await profileCard(user).catch(() => null);
			if (fresh) session.profile = fresh.profile;
			toast.success($_('front.profile_saved'));
			editing = false;
		} catch (err) {
			toast.error($_('front.profile_save_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			saving = false;
		}
	}
</script>

{#if profileQ?.loading && !profileQ.data}
	<div class="flex flex-col gap-4" aria-busy="true" aria-label={$_('common.loading')}>
		<div class="flex items-center gap-4">
			<Skeleton class="size-16 rounded-full" />
			<div class="flex flex-col gap-2">
				<Skeleton class="h-6 w-40" />
				<Skeleton class="h-4 w-24" />
			</div>
		</div>
		<Skeleton class="h-40 rounded-lg" />
	</div>
{:else if profileQ?.error && !profileQ.data}
	<EmptyState title={$_('front.load_failed')} description={profileQ.error.message}>
		<Button variant="outline" onclick={() => profileQ?.refresh()}>{$_('common.retry')}</Button>
	</EmptyState>
{:else if !profile}
	<EmptyState
		title={$_('front.user_not_found')}
		description={$_('front.user_not_found_hint')}
		icon={UserRoundXIcon}
	>
		<Button href={href('/')} variant="outline">{$_('front.back_home')}</Button>
	</EmptyState>
{:else}
	{@render profileView(profile)}
{/if}

{#snippet profileView(p: Profile)}
	<div class="flex flex-col gap-6">
		<section
			class="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-4 sm:flex-row"
		>
			<!-- beside the header (sm and up): 80px, as tall as the name, handle and joined lines -->
			<Avatar user={p.shortname} profile={p} size="xl" />
			<div class="flex min-w-0 flex-1 flex-col gap-1">
				<h1 class="text-2xl font-semibold"><bdi>{name}</bdi></h1>
				<p class="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
					<bdi dir="ltr">@{p.shortname}</bdi>
					<MemberRank user={p.shortname} profile={p} class="text-sm" />
				</p>
				<!-- the person's member tags, all of them (Author belongs to a thread, not here) -->
				<MemberTags user={p.shortname} max={Infinity} class="my-1" />
				{#if since}
					<p class="flex items-center gap-1.5 text-sm text-muted-foreground">
						<CalendarIcon class="size-4" aria-hidden="true" />
						{$_('front.joined', { values: { date: dateFmt.format(since) } })}
					</p>
				{/if}
				{#if p.deleted}
					<p
						class="flex items-center gap-1.5 text-sm text-muted-foreground"
						data-testid="profile-deleted"
					>
						<UserRoundXIcon class="size-4" aria-hidden="true" />
						{$_('yourdata.profile_deleted')}
					</p>
				{/if}
				{#if bioHtml}
					<div
						bind:this={bioEl}
						class="bio mt-2 text-sm leading-relaxed break-words"
						dir="auto"
						{@attach richBlocks(bioHtml, {
							mathFailed: $_('mathdiagrams.math_failed'),
							diagramFailed: $_('mathdiagrams.diagram_failed')
						})}
					>
						<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown sanitizes -->
						{@html bioHtml}
					</div>
					<MentionCard root={bioEl} />
				{/if}
			</div>
			{#if isMe && !editing && !session.suspended}
				<Button variant="outline" size="sm" class="self-start" onclick={() => startEdit(p)}>
					<PencilIcon aria-hidden="true" />
					{$_('front.edit_profile')}
				</Button>
			{:else if canIgnore}
				<Button
					variant="outline"
					size="sm"
					class="self-start"
					disabled={mutes.list === undefined}
					aria-busy={ignoreBusy || undefined}
					title={$_(ignoring ? 'mutes.stop_ignoring_hint' : 'mutes.ignore_hint')}
					onclick={() => toggleIgnore(name)}
					data-testid="ignore-member"
				>
					{#if ignoring}
						<EyeIcon aria-hidden="true" />
						{$_('mutes.stop_ignoring')}
					{:else}
						<EyeOffIcon aria-hidden="true" />
						{$_('mutes.ignore')}
					{/if}
				</Button>
			{/if}
		</section>

		{#if isMe && editing}
			<form
				class="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-4"
				onsubmit={(e) => save(e, p)}
				aria-label={$_('front.edit_profile')}
			>
				<h2 class="text-base font-semibold">{$_('front.edit_profile')}</h2>
				<div class="flex flex-col gap-1.5">
					<Label for="pf-displayname">{$_('front.display_name')}</Label>
					<Input
						id="pf-displayname"
						bind:value={form.displayname}
						maxlength={64}
						required
						dir="auto"
					/>
				</div>
				<div class="flex flex-col gap-1.5">
					<Label for="pf-bio">{$_('front.bio')}</Label>
					<Textarea id="pf-bio" bind:value={form.bio} rows={4} maxlength={2000} dir="auto" />
					<p class="text-xs text-muted-foreground">{$_('front.bio_hint')}</p>
				</div>
				{#if signaturesOn}
					<div class="flex flex-col gap-1.5">
						<Label for="pf-signature">{$_('front.signature')}</Label>
						<Textarea
							id="pf-signature"
							bind:value={form.signature}
							rows={2}
							maxlength={SIGNATURE_MAX}
							dir="auto"
						/>
						<div class="flex items-start justify-between gap-3 text-xs text-muted-foreground">
							<p>{$_('front.signature_hint')}</p>
							<p class="shrink-0" data-testid="signature-count">
								{$_('front.signature_count', {
									values: { n: form.signature.length, max: SIGNATURE_MAX }
								})}
							</p>
						</div>
						{#if signaturePreview}
							<div class="rounded-lg border border-border p-2">
								<p class="mb-1 text-xs font-medium text-muted-foreground">
									{$_('front.signature_preview')}
								</p>
								<div
									dir="auto"
									data-testid="signature-preview"
									class="line-clamp-3 text-xs [overflow-wrap:anywhere] break-words text-muted-foreground"
								>
									<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderSignature sanitizes -->
									{@html signaturePreview}
								</div>
							</div>
						{/if}
					</div>
				{/if}
				<div class="flex flex-col gap-1.5">
					<Label for="pf-locale">{$_('front.preferred_language')}</Label>
					<select
						id="pf-locale"
						bind:value={form.locale}
						class="h-8 w-full max-w-xs rounded-lg border border-input bg-transparent px-2.5 text-sm dark:bg-input/30"
					>
						<option value="">{$_('front.language_default')}</option>
						<option value="ar">{$_('common.locale_ar')}</option>
						<option value="en">{$_('common.locale_en')}</option>
					</select>
				</div>
				<div class="flex flex-col gap-1.5">
					<Label for="pf-avatar">{$_('front.avatar')}</Label>
					<div class="flex items-center gap-3">
						<Avatar user={p.shortname} profile={p} />
						<input
							id="pf-avatar"
							type="file"
							accept="image/*"
							onchange={pickAvatar}
							class="text-sm file:me-3 file:rounded-md file:border file:border-border file:bg-secondary file:px-3 file:py-1 file:text-secondary-foreground"
							aria-describedby={avatarError ? 'pf-avatar-error' : undefined}
						/>
					</div>
					{#if avatarError}
						<p id="pf-avatar-error" class="text-xs text-destructive" role="alert">
							{avatarError}
						</p>
					{/if}
				</div>
				{#if forum.settings?.features.online}
					<div class="flex items-start justify-between gap-4">
						<div class="flex flex-col gap-0.5">
							<Label for="pf-show-online">{$_('front.show_online')}</Label>
							<p class="text-xs text-muted-foreground">{$_('front.show_online_hint')}</p>
						</div>
						<Switch id="pf-show-online" bind:checked={form.showOnline} />
					</div>
				{/if}
				<div class="flex flex-wrap gap-2">
					<Button type="submit" disabled={saving} aria-busy={saving}>
						{saving ? $_('front.saving') : $_('common.save')}
					</Button>
					<Button type="button" variant="ghost" disabled={saving} onclick={() => (editing = false)}>
						{$_('common.cancel')}
					</Button>
				</div>
			</form>
		{/if}

		<!-- posts per day over the last year; none for a deleted member -->
		{#if !p.deleted}
			<ActivityCalendar user={p.shortname} />
		{/if}

		{#if isMe && session.isMember}
			<MutesPanel />
			<YourDataCard />
		{/if}

		{#if session.isModerator && !isMe}
			<!-- staff only, loaded only for them: notes and moderation history (feature 9) -->
			{#await import('$lib/components/moderation/MemberModPanel.svelte') then panel}
				<panel.default user={p.shortname} {name} />
			{/await}
		{/if}

		<a
			href={link(`/search?author=${encodeURIComponent(user)}`)}
			class="self-start text-sm text-primary hover:underline"
		>
			{$_('front.search_member_posts')}
		</a>

		<Tabs.Root bind:value={tab}>
			<Tabs.List aria-label={$_('pages.profile_tabs')}>
				<Tabs.Trigger value="threads">{$_('pages.tab_threads')}</Tabs.Trigger>
				<Tabs.Trigger value="replies">{$_('pages.tab_replies')}</Tabs.Trigger>
			</Tabs.List>

			<Tabs.Content value="threads" class="pt-3">
				{#if postsQ?.data?.threads.length}
					<ul class="m-0 list-none border-t border-border p-0">
						{#each postsQ.data.threads as t (repliesSubpath(t.ref))}
							<li class="flex flex-col gap-1 border-b border-border px-1 py-3">
								<a href={link(threadUrl(t))} class="font-medium text-foreground hover:underline"
									><bdi>{t.body.title}</bdi></a
								>
								<div class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
									<CategoryChip category={forum.category(t.category) ?? t.category} size="sm" />
									<time class="tabular-nums" datetime={t.createdAt.toISOString()}>
										{formatRelative(t.createdAt, i18n.locale)}
									</time>
								</div>
							</li>
						{/each}
					</ul>
				{:else if !postsQ || postsQ.loading}
					<div class="flex flex-col gap-2" aria-busy="true">
						{#each { length: 3 }, i (i)}
							<Skeleton class="h-12 rounded-lg" />
						{/each}
					</div>
				{:else}
					<EmptyState
						title={$_('front.no_threads_by_user')}
						icon={MessagesSquareIcon}
						class="py-8"
					/>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="replies" class="pt-3">
				{#if postsQ?.data?.replies.length}
					{@const titles = postsQ.data.titles}
					<ul bind:this={repliesEl} class="m-0 list-none border-t border-border p-0">
						{#each postsQ.data.replies as r (repliesSubpath(r.ref))}
							{@const category = parsePostSubpath(r.thread.subpath)?.category ?? ''}
							<li class="flex flex-col gap-1 border-b border-border px-1 py-3">
								<a
									href={link(
										threadUrl({ category, shortname: r.thread.shortname }) +
											`#${encodeURIComponent(r.shortname)}`
									)}
									class="text-sm font-medium text-foreground hover:underline"
								>
									<bdi>{titles.get(repliesSubpath(r.thread)) || $_('front.untitled_thread')}</bdi>
								</a>
								<p class="line-clamp-2 text-sm text-muted-foreground">
									<bdi
										>{#if r.body.deleted}{$_(
												'front.deleted'
											)}{:else}{#each excerptParts(r) as part, i (i)}{#if part.mention}<a
														href={link(userUrl(part.mention))}
														data-mention={part.mention}
														dir="auto"
														class="text-primary hover:underline">{part.text}</a
													>{:else}{part.text}{/if}{/each}{/if}</bdi
									>
								</p>
								<time
									class="text-xs text-muted-foreground tabular-nums"
									datetime={r.createdAt.toISOString()}
								>
									{formatRelative(r.createdAt, i18n.locale)}
								</time>
							</li>
						{/each}
					</ul>
					<MentionCard root={repliesEl} />
				{:else if !postsQ || postsQ.loading}
					<div class="flex flex-col gap-2" aria-busy="true">
						{#each { length: 3 }, i (i)}
							<Skeleton class="h-12 rounded-lg" />
						{/each}
					</div>
				{:else}
					<EmptyState
						title={$_('front.no_replies_by_user')}
						icon={MessageSquareIcon}
						class="py-8"
					/>
				{/if}
			</Tabs.Content>
		</Tabs.Root>
	</div>
{/snippet}

<style>
	.bio :global(:where(p, ul, ol, blockquote)) {
		margin-block: 0.5em;
	}
	.bio :global(:where(p, ul, ol, blockquote):first-child) {
		margin-block-start: 0;
	}
	.bio :global(a) {
		color: var(--primary);
		text-decoration: underline;
	}
	.bio :global(ul) {
		list-style: disc;
		padding-inline-start: 1.5em;
	}
	.bio :global(ol) {
		list-style: decimal;
		padding-inline-start: 1.5em;
	}
</style>
