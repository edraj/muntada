<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ImageIcon from '@lucide/svelte/icons/image';
	import InfoIcon from '@lucide/svelte/icons/info';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import UploadIcon from '@lucide/svelte/icons/upload';
	import XIcon from '@lucide/svelte/icons/x';
	import AnnouncementCard from '$lib/components/admin/AnnouncementCard.svelte';
	import AutomodCard from '$lib/components/admin/AutomodCard.svelte';
	import FilesSettings from '$lib/components/admin/FilesSettings.svelte';
	import ForumPagesCard from '$lib/components/admin/ForumPagesCard.svelte';
	import I18nTextInput from '$lib/components/admin/I18nTextInput.svelte';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import ServerAdminDialog from '$lib/components/admin/ServerAdminDialog.svelte';
	import ReactionColorPicker from '$lib/components/admin/ReactionColorPicker.svelte';
	import ReactionIconPicker from '$lib/components/admin/ReactionIconPicker.svelte';
	import RanksCard from '$lib/components/admin/RanksCard.svelte';
	import ReviewQueueCard from '$lib/components/admin/ReviewQueueCard.svelte';
	import SeoDiscoveryCard from '$lib/components/admin/SeoDiscoveryCard.svelte';
	import SeoHealthCard from '$lib/components/admin/SeoHealthCard.svelte';
	import SeoHostingCard from '$lib/components/admin/SeoHostingCard.svelte';
	import SeoIndexingCard from '$lib/components/admin/SeoIndexingCard.svelte';
	import BrandPanel from '$lib/components/auth/BrandPanel.svelte';
	import ReactionIcon from '$lib/components/post/ReactionIcon.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Switch } from '$lib/components/ui/switch';
	import type { DmartOps } from '$lib/dmart/client';
	import { formatNumber, pickText } from '$lib/format';
	import { authBrand } from '$lib/forum/authBrand';
	import {
		APP_ICON_ACCEPT,
		BRAND_ASSET_ACCEPT,
		removeBrandAsset,
		homeTopRefused,
		setRequireLogin,
		updateSettings,
		uploadBrandAsset,
		validateSettings,
		withReactionColor,
		withReactionKind,
		withoutReactionKind
	} from '$lib/forum/admin/settingsAdmin';
	import { cachedEventsState } from '$lib/forum/events';
	import { cachedPreviewRoute, cachedPreviewsState } from '$lib/forum/previews';
	import { keepQueueFeatures } from '$lib/forum/queue';
	import { cachedSeoState } from '$lib/forum/seo';
	import type { BrandAsset } from '$lib/forum/settings';
	import { LOCALES, dirFor, i18n } from '$lib/i18n';
	import { BUILTIN_REACTION_ICONS, isBuiltinReactionKind } from '$lib/model/reactionIcons';
	import {
		DEFAULT_REPLIES_PER_PAGE,
		REPLY_PAGE_SIZES,
		normalizeThreadSettings
	} from '$lib/model/seo';
	import type { ForumSettings, SignupMode } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	let form = $state<ForumSettings | null>(null);
	/** Whether "Update forum" brought events (its marker): the switch waits for it. */
	const eventsState = $derived(cachedEventsState());
	/** dmart's own upload limit (MB), once FilesSettings has read it: the file size may not pass it. */
	let filesLimit = $state<number | null>(null);
	/** Whether "Update forum" brought link previews (its marker), and montada_api makes them. */
	const previewsState = $derived(cachedPreviewsState());
	const previewRoute = $derived(cachedPreviewRoute());
	/** Whether "Update forum" brought SEO & reply pagination (its marker). */
	const seoState = $derived(cachedSeoState());
	let saved = $state('');
	let busy = $state(false);
	let errors = $state<string[]>([]);
	/** An older forum refused Top as the home page: said under the radios until the next save. */
	let homeRefused = $state(false);
	let uploading = $state<BrandAsset | null>(null);
	let removing = $state<BrandAsset | null>(null);
	const assetBusy = $derived(uploading !== null || removing !== null);
	let newKind = $state('');
	/** The icon picked for the kind being added ('' until one is). */
	let newIcon = $state('');
	/** The color picked for the kind being added ('' until one is: the kind's default, plain for a custom one). */
	let newColor = $state('');
	/** Why the last Add was refused, said under the add row (cleared by the next Add). */
	let addError = $state<string | null>(null);

	// require-login: turning it on is a plain confirmation; turning it off goes through the shared
	// server-admin prompt, which holds the csdmart administrator's sign-in only while it is open
	let onOpen = $state(false);
	let serverAdmin: ServerAdminDialog | undefined;

	$effect(() => {
		if (!form && forum.settings) load(forum.settings);
	});

	function load(s: ForumSettings): void {
		const copy = structuredClone($state.snapshot(s)) as ForumSettings;
		copy.threads = normalizeThreadSettings(copy.threads);
		form = copy;
		saved = JSON.stringify(form);
	}

	const dirty = $derived(form !== null && JSON.stringify(form) !== saved);
	const requireLogin = $derived(forum.settings?.access.require_login_to_read ?? false);
	const customKinds = $derived(
		form ? form.features.reaction_kinds.filter((k) => !isBuiltinReactionKind(k)) : []
	);

	/** Lists or unlists a kind with its icon (Jawab's helpful kind stays a listed one). */
	function toggleKind(kind: string): void {
		if (!form) return;
		if (form.features.reaction_kinds.includes(kind))
			form.features = withoutReactionKind(form.features, kind);
		else {
			const next = withReactionKind(form.features, kind, '');
			if (!('error' in next)) form.features = next;
		}
	}

	/** A listed custom kind's new icon. */
	function setKindIcon(kind: string, icon: string): void {
		if (!form) return;
		const next = withReactionKind(form.features, kind, icon);
		if (!('error' in next)) form.features = next;
	}

	/** A listed kind's new color (built-in kinds too). */
	function setKindColor(kind: string, color: string): void {
		if (form) form.features = withReactionColor(form.features, kind, color);
	}

	/** Adds the typed kind with the picked icon and color (a custom kind refuses without an icon). */
	function addKind(): void {
		if (!form) return;
		const next = withReactionKind(form.features, newKind, newIcon, newColor);
		if ('error' in next) {
			addError = next.error;
			return;
		}
		form.features = next;
		addError = null;
		newKind = '';
		newIcon = '';
		newColor = '';
	}

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form) return;
		const mine = $state.snapshot(form) as ForumSettings;
		errors = validateSettings(mine);
		const files = mine.features.files;
		if (
			files &&
			filesLimit !== null &&
			files.max_mb > filesLimit &&
			!errors.includes('attachfiles.err_max_mb')
		)
			errors = [...errors, 'attachfiles.err_max_mb'];
		homeRefused = false;
		if (errors.length) return;
		busy = true;
		try {
			// only this page's fields: theme, post types and the require-login switch stay as stored
			const next = await updateSettings((s) => ({
				...s,
				name: mine.name,
				tagline: mine.tagline,
				default_locale: mine.default_locale,
				// the approval queue's keys are the queue card's (its switch rewrites the member role):
				// always as stored now, never as this form loaded them
				features: keepQueueFeatures(mine.features, s.features),
				access: { ...s.access, signup: mine.access.signup },
				auth: mine.auth,
				home: mine.home,
				auth_page: mine.auth_page,
				...(seoState.data === 'ready' && mine.threads ? { threads: mine.threads } : {})
			}));
			load(next);
			await forum.load();
			toast.success($_('customize.settings_saved'));
		} catch (err) {
			if (homeTopRefused(mine.home.default_view, err)) {
				// the radios sit far above the Save bar: say it there, and as a toast at the bar
				homeRefused = true;
				toast.error($_('customize.err_home_view_update'));
			} else notifyError(err);
		} finally {
			busy = false;
		}
	}

	async function pick(kind: BrandAsset, e: Event & { currentTarget: HTMLInputElement }) {
		const file = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (!file) return;
		uploading = kind;
		try {
			await uploadBrandAsset(kind, file);
			await forum.load();
			toast.success($_('customize.uploaded'));
		} catch (err) {
			notifyError(err);
		} finally {
			uploading = null;
		}
	}

	async function removeAsset(kind: BrandAsset): Promise<void> {
		removing = kind;
		try {
			await removeBrandAsset(kind);
			await forum.load();
			toast.success($_('authpage.background_removed'));
		} catch (err) {
			notifyError(err);
		} finally {
			removing = null;
		}
	}

	function askRequireLogin(on: boolean): void {
		if (on === requireLogin) return;
		if (on) onOpen = true;
		else void serverAdmin?.start();
	}

	async function turnOn(): Promise<void> {
		busy = true;
		try {
			await setRequireLogin(true);
			await forum.load();
			onOpen = false;
			toast.success($_('customize.require_login_now_on'));
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}

	async function turnOff(ops: DmartOps): Promise<void> {
		await setRequireLogin(false, ops);
		await forum.load();
	}

	const SIGNUP: SignupMode[] = ['open', 'invite', 'closed'];
	const radioCard =
		'flex cursor-pointer items-center gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50';
</script>

{#snippet toggle(
	id: string,
	label: string,
	hint: string,
	checked: boolean,
	set: (v: boolean) => void
)}
	<div class="flex items-start justify-between gap-4">
		<div class="flex flex-col gap-0.5">
			<label for={id} class="text-sm font-medium">{label}</label>
			<p class="text-xs text-muted-foreground">{hint}</p>
		</div>
		<Switch {id} bind:checked={() => checked, set} />
	</div>
{/snippet}

{#snippet asset(
	kind: BrandAsset,
	url: string | null,
	label: string,
	hint: string,
	removable: boolean
)}
	<div class="flex flex-wrap items-center gap-3">
		<div
			class={cn(
				'flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted',
				kind === 'favicon' ? 'size-10' : 'size-14'
			)}
		>
			{#if url}
				<img
					src={url}
					alt=""
					class={cn('size-full', kind === 'auth_background' ? 'object-cover' : 'object-contain')}
				/>
			{:else}
				<ImageIcon class="size-5 text-muted-foreground" aria-hidden="true" />
			{/if}
		</div>
		<div class="flex min-w-0 flex-1 basis-48 flex-col gap-1">
			<span class="text-sm font-medium">{label}</span>
			<span class="text-xs text-muted-foreground">{hint}</span>
		</div>
		{#if removable && url}
			<Button
				type="button"
				variant="ghost"
				class="shrink-0 text-destructive hover:text-destructive"
				disabled={assetBusy}
				onclick={() => removeAsset(kind)}
			>
				<TrashIcon aria-hidden="true" />
				{removing === kind ? $_('authpage.background_removing') : $_('authpage.background_remove')}
			</Button>
		{/if}
		<label
			class={cn(
				'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
				assetBusy && 'pointer-events-none opacity-50'
			)}
		>
			<UploadIcon class="size-4" aria-hidden="true" />
			{uploading === kind
				? $_('customize.uploading')
				: url
					? $_('customize.replace')
					: $_('customize.upload')}
			<input
				type="file"
				class="sr-only"
				accept={kind === 'app_icon' ? APP_ICON_ACCEPT : BRAND_ASSET_ACCEPT}
				disabled={assetBusy}
				onchange={(e) => pick(kind, e)}
			/>
		</label>
	</div>
{/snippet}

<div class="flex flex-col gap-6">
	<header class="flex flex-col gap-1">
		<h1 class="text-xl font-semibold">{$_('customize.settings_title')}</h1>
		<p class="text-sm text-muted-foreground">{$_('customize.settings_intro')}</p>
	</header>

	<AnnouncementCard />
	<ForumPagesCard />
	<AutomodCard />

	{#if !form}
		<div class="flex flex-col gap-4" aria-busy="true">
			<Skeleton class="h-48 w-full rounded-xl" />
			<Skeleton class="h-48 w-full rounded-xl" />
		</div>
	{:else}
		<form class="flex flex-col gap-6" onsubmit={save} novalidate>
			{#if errors.length}
				<div
					role="alert"
					class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
				>
					<ul class="list-inside list-disc space-y-1">
						{#each errors as err (err)}<li>{$_(err)}</li>{/each}
					</ul>
				</div>
			{/if}

			<Card.Root>
				<Card.Header><Card.Title>{$_('customize.branding')}</Card.Title></Card.Header>
				<Card.Content class="flex flex-col gap-5">
					<I18nTextInput id="set-name" label={$_('customize.forum_name')} bind:value={form.name} />
					<I18nTextInput
						id="set-tagline"
						label={$_('customize.tagline')}
						bind:value={form.tagline}
					/>
					<div class="flex flex-col gap-4 border-t border-border pt-4">
						{@render asset(
							'logo',
							forum.logo,
							$_('customize.logo'),
							$_('customize.logo_hint'),
							false
						)}
						{@render asset(
							'favicon',
							forum.favicon,
							$_('customize.favicon'),
							$_('customize.favicon_hint'),
							false
						)}
						{@render asset(
							'app_icon',
							forum.appIcon,
							$_('customize.asset_app_icon'),
							$_('customize.asset_app_icon_hint'),
							false
						)}
					</div>
					<div class="border-t border-border pt-4">
						<fieldset class="flex min-w-0 flex-col gap-4" aria-describedby="set-auth-page-hint">
							<legend class="mb-0.5 text-sm font-medium">{$_('authpage.admin_title')}</legend>
							<p id="set-auth-page-hint" class="text-xs text-muted-foreground">
								{$_('authpage.admin_hint')}
							</p>
							<I18nTextInput
								id="set-auth-title"
								label={$_('authpage.title')}
								bind:value={form.auth_page.title}
							/>
							<I18nTextInput
								id="set-auth-description"
								label={$_('authpage.description')}
								multiline
								bind:value={form.auth_page.description}
							/>
							{@render asset(
								'auth_background',
								forum.authBackground,
								$_('authpage.background'),
								$_('authpage.background_hint'),
								true
							)}
							<div class="flex flex-wrap gap-4">
								{#each LOCALES as lang (lang)}
									<figure class="flex flex-col gap-1.5">
										<figcaption class="text-xs text-muted-foreground">
											{$_('authpage.preview', {
												values: { lang: $_(`customize.lang_${lang}`) }
											})}
										</figcaption>
										<div
											class="h-[350px] w-[280px] overflow-hidden rounded-[10px] border border-border"
											{lang}
											dir={dirFor(lang)}
										>
											<div
												class="h-[700px] w-[560px] origin-top-left scale-50 rtl:origin-top-right"
											>
												<BrandPanel
													brand={authBrand(form, lang, forum.logo)}
													name={pickText(form.name, lang)}
													background={forum.authBackground}
												/>
											</div>
										</div>
									</figure>
								{/each}
							</div>
						</fieldset>
					</div>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header><Card.Title>{$_('customize.language')}</Card.Title></Card.Header>
				<Card.Content class="grid gap-5 sm:grid-cols-2">
					<div class="flex flex-col gap-1.5">
						<label for="set-locale" class="text-sm font-medium"
							>{$_('customize.default_locale')}</label
						>
						<select
							id="set-locale"
							class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
							bind:value={form.default_locale}
						>
							<option value="ar">{$_('customize.lang_ar')}</option>
							<option value="en">{$_('customize.lang_en')}</option>
						</select>
						<p class="text-xs text-muted-foreground">{$_('customize.default_locale_hint')}</p>
					</div>
					<fieldset class="flex flex-col gap-1.5">
						<legend class="mb-1.5 text-sm font-medium">{$_('customize.home_view')}</legend>
						<div class="flex flex-wrap gap-2">
							{#each ['latest', 'top', 'categories'] as const as view (view)}
								<label class={radioCard}>
									<input
										type="radio"
										class="size-4 accent-primary"
										name="set-home"
										value={view}
										bind:group={form.home.default_view}
									/>
									{$_(`customize.home_${view}`)}
								</label>
							{/each}
						</div>
						{#if homeRefused}
							<p class="text-sm text-destructive" data-testid="home-view-refused">
								{$_('customize.err_home_view_update')}
								<a href={href('/setup')} class="font-medium underline">
									{$_('customize.open_setup')}
								</a>
							</p>
						{/if}
					</fieldset>
					<fieldset
						class="flex flex-col gap-2 border-t border-border pt-4 sm:col-span-2"
						disabled={seoState.data !== 'ready'}
					>
						<legend class="mb-1 text-sm font-medium">{$_('seo.replies_per_page')}</legend>
						<div class="flex flex-wrap gap-2">
							{#each REPLY_PAGE_SIZES as n (n)}
								<label class={radioCard}>
									<input
										type="radio"
										class="size-4 accent-primary"
										name="set-replies-per-page"
										value={n}
										checked={(form.threads?.replies_per_page ?? DEFAULT_REPLIES_PER_PAGE) === n}
										onchange={() => form && (form.threads = { replies_per_page: n })}
										data-testid="replies-per-page-{n}"
									/>
									{$_('seo.replies_per_page_option', {
										values: { n: formatNumber(n, i18n.locale) }
									})}
								</label>
							{/each}
						</div>
						<p class="text-xs text-muted-foreground">{$_('seo.replies_per_page_hint')}</p>
						{#if seoState.data === 'needs_update'}
							<MemberTagsUpdateHint text={$_('seo.needs_update')} />
						{/if}
					</fieldset>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header><Card.Title>{$_('customize.features')}</Card.Title></Card.Header>
				<Card.Content class="flex flex-col gap-5">
					{@render toggle(
						'set-reactions',
						$_('customize.feature_reactions'),
						$_('customize.feature_reactions_hint'),
						form.features.reactions,
						(v) => form && (form.features.reactions = v)
					)}
					{#if form.features.reactions}
						<fieldset class="flex flex-col gap-2 ps-1">
							<legend class="mb-2 text-sm font-medium">{$_('customize.reaction_kinds')}</legend>
							<div class="flex flex-wrap gap-2">
								{#each Object.keys(BUILTIN_REACTION_ICONS) as kind (kind)}
									{@const on = form.features.reaction_kinds.includes(kind)}
									<span
										class={cn(
											'inline-flex items-center rounded-full border text-sm transition-colors',
											on
												? 'border-primary bg-primary/10 text-foreground'
												: 'border-border text-muted-foreground hover:bg-muted'
										)}
									>
										<button
											type="button"
											aria-pressed={on}
											class={cn(
												'inline-flex items-center gap-1.5 rounded-full py-1 ps-3',
												on ? 'pe-1' : 'pe-3'
											)}
											onclick={() => toggleKind(kind)}
										>
											<ReactionIcon
												{kind}
												icons={form.features.reaction_icons}
												colors={form.features.reaction_colors}
											/>
											<span dir="ltr">{kind}</span>
										</button>
										{#if on}
											<ReactionColorPicker
												bind:value={
													() => form?.features.reaction_colors?.[kind] ?? 'plain',
													(color) => setKindColor(kind, color)
												}
												label={$_('customize.reaction_color_change', { values: { kind } })}
												class="me-1 size-6 rounded-full border-transparent bg-transparent"
											/>
										{/if}
									</span>
								{/each}
								{#each customKinds as kind (kind)}
									<span
										class="inline-flex items-center gap-1 rounded-full border border-primary bg-primary/10 py-0.5 ps-0.5 pe-1 text-sm"
									>
										<ReactionIconPicker
											bind:value={
												() => form?.features.reaction_icons?.[kind] ?? '',
												(icon) => setKindIcon(kind, icon)
											}
											label={$_('customize.reaction_icon_change', { values: { kind } })}
											color={form?.features.reaction_colors?.[kind]}
											class="size-7 rounded-full border-transparent bg-transparent"
										/>
										<span dir="ltr">{kind}</span>
										<ReactionColorPicker
											bind:value={
												() => form?.features.reaction_colors?.[kind] ?? 'plain',
												(color) => setKindColor(kind, color)
											}
											label={$_('customize.reaction_color_change', { values: { kind } })}
											class="size-6 rounded-full border-transparent bg-transparent"
										/>
										<button
											type="button"
											class="rounded-full p-0.5 hover:bg-muted"
											aria-label={$_('customize.reaction_remove', { values: { kind } })}
											onclick={() => toggleKind(kind)}
										>
											<XIcon class="size-3.5" aria-hidden="true" />
										</button>
									</span>
								{/each}
							</div>
							<div class="flex max-w-sm items-center gap-2">
								<ReactionIconPicker
									bind:value={newIcon}
									label={$_('customize.reaction_icon_pick')}
									color={newColor}
								/>
								<ReactionColorPicker
									bind:value={newColor}
									label={$_('customize.reaction_color_pick')}
								/>
								<Input
									dir="ltr"
									class="font-mono"
									maxlength={24}
									aria-label={$_('customize.reaction_new')}
									placeholder={$_('customize.reaction_new_placeholder')}
									bind:value={newKind}
									onkeydown={(e) => {
										if (e.key === 'Enter') {
											e.preventDefault();
											addKind();
										}
									}}
								/>
								<Button type="button" variant="outline" onclick={addKind}>
									<PlusIcon />
									{$_('customize.reaction_add')}
								</Button>
							</div>
							{#if addError}
								<p role="alert" class="text-sm text-destructive" data-testid="reaction-add-error">
									{$_(addError)}
								</p>
							{/if}
						</fieldset>
						<fieldset class="flex flex-col gap-2 ps-1">
							<legend class="mb-2 text-sm font-medium">{$_('customize.helpful_kind')}</legend>
							<div class="flex flex-wrap gap-2">
								{#each form.features.reaction_kinds as kind (kind)}
									{@const on = form.features.helpful_kind === kind}
									<label
										class={cn(
											'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
											on
												? 'border-primary bg-primary/10 text-foreground'
												: 'border-border text-muted-foreground hover:bg-muted'
										)}
									>
										<input
											type="radio"
											class="sr-only"
											name="set-helpful-kind"
											value={kind}
											checked={on}
											onchange={() => form && (form.features.helpful_kind = kind)}
										/>
										<ReactionIcon
											{kind}
											icons={form.features.reaction_icons}
											colors={form.features.reaction_colors}
										/>
										<span dir="ltr">{kind}</span>
									</label>
								{/each}
							</div>
							<p class="text-xs text-muted-foreground">{$_('customize.helpful_kind_hint')}</p>
						</fieldset>
					{/if}
					{@render toggle(
						'set-polls',
						$_('customize.feature_polls'),
						$_('customize.feature_polls_hint'),
						form.features.polls,
						(v) => form && (form.features.polls = v)
					)}
					{@render toggle(
						'set-attachments',
						$_('customize.feature_attachments'),
						$_('customize.feature_attachments_hint'),
						form.features.attachments,
						(v) => form && (form.features.attachments = v)
					)}
					{#if form.features.attachments}
						<div class="flex max-w-xs flex-col gap-1.5 ps-1">
							<label for="set-max-mb" class="text-sm font-medium"
								>{$_('customize.max_attachment')}</label
							>
							<Input
								id="set-max-mb"
								type="number"
								min={1}
								max={100}
								step={1}
								bind:value={form.features.max_attachment_mb}
							/>
						</div>
					{/if}
					<FilesSettings bind:files={form.features.files} bind:limitMb={filesLimit} />
					{@render toggle(
						'set-notifications',
						$_('customize.feature_notifications'),
						$_('customize.feature_notifications_hint'),
						form.features.notifications,
						(v) => form && (form.features.notifications = v)
					)}
					{@render toggle(
						'set-online',
						$_('customize.feature_online'),
						$_('customize.feature_online_hint'),
						form.features.online,
						(v) => form && (form.features.online = v)
					)}
					{@render toggle(
						'set-signatures',
						$_('customize.feature_signatures'),
						$_('customize.feature_signatures_hint'),
						form.features.signatures,
						(v) => form && (form.features.signatures = v)
					)}
					{@render toggle(
						'set-top-contributors',
						$_('customize.feature_top_contributors'),
						$_('customize.feature_top_contributors_hint'),
						form.features.top_contributors,
						(v) => form && (form.features.top_contributors = v)
					)}
					<div class="flex flex-col gap-2">
						<div class="flex items-start justify-between gap-4">
							<div class="flex flex-col gap-0.5">
								<label for="set-events" class="text-sm font-medium"
									>{$_('events.feature_label')}</label
								>
								<p class="text-xs text-muted-foreground">{$_('events.feature_hint')}</p>
							</div>
							<Switch
								id="set-events"
								disabled={eventsState.data !== 'ready'}
								bind:checked={
									() => form?.features.events ?? false, (v) => form && (form.features.events = v)
								}
							/>
						</div>
						{#if eventsState.data === 'needs_update'}
							<MemberTagsUpdateHint text={$_('events.needs_update')} />
						{/if}
					</div>
					<div class="flex flex-col gap-2">
						<div class="flex items-start justify-between gap-4">
							<div class="flex flex-col gap-0.5">
								<label for="set-link-previews" class="text-sm font-medium"
									>{$_('linkpreviews.feature_label')}</label
								>
								<p class="text-xs text-muted-foreground">{$_('linkpreviews.feature_hint')}</p>
							</div>
							<Switch
								id="set-link-previews"
								disabled={previewsState.data !== 'ready'}
								bind:checked={
									() => form?.features.link_previews !== false,
									(v) => form && (form.features.link_previews = v)
								}
							/>
						</div>
						{#if previewsState.data === 'needs_update'}
							<MemberTagsUpdateHint text={$_('linkpreviews.needs_update')} />
						{:else if previewsState.data === 'ready' && previewRoute.data === false}
							<p class="text-xs text-muted-foreground" data-testid="link-previews-plugin">
								{$_('linkpreviews.needs_plugin')}
							</p>
						{/if}
					</div>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header><Card.Title>{$_('customize.access')}</Card.Title></Card.Header>
				<Card.Content class="flex flex-col gap-5">
					<div class="flex items-start justify-between gap-4">
						<div class="flex flex-col gap-0.5">
							<label for="set-require-login" class="flex items-center gap-1.5 text-sm font-medium">
								<LockIcon class="size-4" aria-hidden="true" />
								{$_('customize.require_login')}
							</label>
							<p class="text-xs text-muted-foreground">{$_('customize.require_login_hint')}</p>
						</div>
						<Switch
							id="set-require-login"
							disabled={busy}
							bind:checked={() => requireLogin, askRequireLogin}
						/>
					</div>

					<fieldset class="flex flex-col gap-2 border-t border-border pt-4">
						<legend class="mb-2 text-sm font-medium">{$_('customize.signup')}</legend>
						<div class="grid gap-2 sm:grid-cols-3">
							{#each SIGNUP as mode (mode)}
								<label class={radioCard}>
									<input
										type="radio"
										class="size-4 shrink-0 accent-primary"
										name="set-signup"
										value={mode}
										bind:group={form.access.signup}
									/>
									{$_(`customize.signup_${mode}`)}
								</label>
							{/each}
						</div>
						<p class="flex gap-2 rounded-lg bg-muted p-3 text-xs text-muted-foreground">
							<InfoIcon class="size-4 shrink-0" aria-hidden="true" />
							<span>{$_('customize.signup_note')}</span>
						</p>
					</fieldset>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header><Card.Title>{$_('customize.auth_methods')}</Card.Title></Card.Header>
				<Card.Content class="flex flex-col gap-5">
					{@render toggle(
						'set-auth-password',
						$_('customize.auth_password'),
						$_('customize.auth_password_hint'),
						form.auth.password,
						(v) => form && (form.auth.password = v)
					)}
					{@render toggle(
						'set-auth-otp',
						$_('customize.auth_otp'),
						$_('customize.auth_otp_hint'),
						form.auth.otp,
						(v) => form && (form.auth.otp = v)
					)}
				</Card.Content>
			</Card.Root>

			<div
				class="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur"
			>
				<Button
					type="button"
					variant="ghost"
					disabled={!dirty || busy}
					onclick={() => forum.settings && load(forum.settings)}
				>
					{$_('customize.discard')}
				</Button>
				<Button type="submit" disabled={!dirty || busy}>
					{busy ? $_('customize.saving') : $_('customize.save')}
				</Button>
			</div>
		</form>
		<!-- the approval queue: its own switch, outside the form (feature 8) -->
		<ReviewQueueCard />
		<!-- earned ranks: their own card and save, outside the form -->
		<RanksCard />
		<!-- search engine visibility, verification, diagnostics & hosting config -->
		<SeoHealthCard />
		<SeoIndexingCard />
		<SeoDiscoveryCard />
		<SeoHostingCard />
	{/if}
</div>

<Dialog.Root bind:open={onOpen}>
	<Dialog.Content showCloseButton={false} class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{$_('customize.require_login_on_title')}</Dialog.Title>
			<Dialog.Description>{$_('customize.require_login_on_body')}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="ghost" disabled={busy} onclick={() => (onOpen = false)}>
				{$_('customize.cancel')}
			</Button>
			<Button disabled={busy} onclick={turnOn}>{$_('customize.require_login_on_confirm')}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<ServerAdminDialog
	bind:this={serverAdmin}
	title={$_('customize.require_login_off_title')}
	body={$_('customize.require_login_off_body')}
	summary={$_('customize.require_login_off_sessions')}
	confirmLabel={$_('customize.require_login_off_confirm')}
	run={turnOff}
	ondone={() => toast.success($_('customize.require_login_now_off'))}
/>
