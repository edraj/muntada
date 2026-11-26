<!--
  The welcome checklist (round 3; model/welcome.ts has the rules): for a member whose account is
  under 30 days old, a card of first steps on the home page, each checked by itself and linking to
  where it is done, with "2 of 4 done" and Hide. Gone for good once every step it needs is done.
  Every layout draws it from here: the home page above its list (spot "main"), Saha's and Jawab's
  side columns at their top from 1100px (spot "side"); each instance draws only where it belongs
  (spot.ts), and reads nothing anywhere else, nor for a visitor, a member past 30 days, or one who
  hid it or finished it. Classic gets its header strip, as its home blocks do.
  Props: spot ('main' | 'side').
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { page } from '$app/state';
	import { MediaQuery } from 'svelte/reactivity';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import PenLineIcon from '@lucide/svelte/icons/pen-line';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
	import SmartphoneIcon from '@lucide/svelte/icons/smartphone';
	import TagIcon from '@lucide/svelte/icons/tag';
	import UserRoundPenIcon from '@lucide/svelte/icons/user-round-pen';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { cachedFollowTopicsState, cachedTopicFollows } from '$lib/forum/followTopics';
	import { cachedProfile } from '$lib/forum/profiles';
	import { cachedPushState, pushSupported } from '$lib/forum/push';
	import {
		cachedJoinedAt,
		cachedPosted,
		cachedPushDevice,
		cachedPushKey
	} from '$lib/forum/welcome';
	import { i18n } from '$lib/i18n';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { userUrl } from '$lib/model/paths';
	import {
		hasPictureOrBio,
		isNewAccount,
		welcomeProgress,
		welcomeSteps,
		welcomeVerdict,
		type Fact,
		type WelcomeStepKey
	} from '$lib/model/welcome';
	import { href, listUrl } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { markWelcome, welcomeRecord } from '$lib/state/welcome.svelte';
	import { cn } from '$lib/utils';
	import { SIDE_BESIDE_QUERY, welcomeSpot } from './spot';

	let { spot }: { spot: 'main' | 'side' } = $props();

	const wide = new MediaQuery(SIDE_BESIDE_QUERY);
	const supported = pushSupported();
	const now = new Date();

	const here = $derived(
		page.route.id === '/(front)' && welcomeSpot(pageLayout.shell, wide.current) === spot
	);
	const settings = $derived(forum.settings);
	/** The member it may be for: signed in with a forum role, not suspended (they post nothing). */
	const me = $derived(
		here && settings && session.isMember && !session.suspended
			? (session.user?.shortname ?? null)
			: null
	);
	const record = $derived(me ? welcomeRecord(me) : null);
	const open = $derived(!!record && !record.hidden && !record.done);

	// Each read in a derived of its own, and none before the one it waits for.
	const joinedQ = $derived(me && open ? cachedJoinedAt(me) : null);
	const isNew = $derived(joinedQ?.data !== undefined && isNewAccount(joinedQ.data, now));
	/** The member gets the card: every other read waits for this. */
	const on = $derived(open && isNew);

	const profileQ = $derived(me && on ? cachedProfile(me) : null);
	const followStateQ = $derived(on ? cachedFollowTopicsState() : null);
	const followsQ = $derived(
		me && on && followStateQ?.data === 'ready' ? cachedTopicFollows(me) : null
	);
	const scopes = $derived(on ? session.access.scopes : []);
	const postedQ = $derived(
		me && on && !record?.posted && scopes.length ? cachedPosted(me, scopes) : null
	);
	const pushStateQ = $derived(on && supported ? cachedPushState() : null);
	const keyQ = $derived(me && on && pushStateQ?.data === 'ready' ? cachedPushKey(me) : null);
	const deviceQ = $derived(me && on && keyQ?.data ? cachedPushDevice(me, keyQ.data) : null);

	/** A read's answer as a fact: undefined while it is read, false when it failed. */
	function fact<T>(
		q: { data: T | undefined; error: Error | null } | null,
		of: (d: T) => boolean
	): Fact {
		if (!q) return undefined;
		if (q.data !== undefined) return of(q.data);
		return q.error ? false : undefined;
	}

	const steps = $derived.by(() => {
		if (!on || !settings) return null;
		const followState = followStateQ?.data;
		const pushState = !supported ? 'off' : pushStateQ?.data;
		return welcomeSteps({
			profile: fact(profileQ, hasPictureOrBio),
			rules: settings.pages?.rules === true,
			rulesRead: record?.rules === true,
			// a marker that couldn't be read counts as there: the step stays, never done by mistake
			followOffered: followState === undefined ? undefined : followState !== 'needs_update',
			follows: followState === 'ready' ? fact(followsQ, (f) => f.length > 0) : false,
			posted: record?.posted ? true : scopes.length ? fact(postedQ, (p) => p) : false,
			pushOffered:
				pushState === undefined
					? undefined
					: pushState !== 'ready'
						? false
						: keyQ?.data === undefined
							? keyQ?.error
								? false
								: undefined
							: keyQ.data !== null,
			pushOn: fact(deviceQ, (d) => d === 'on')
		});
	});
	const verdict = $derived(welcomeVerdict(steps));
	const progress = $derived(steps ? welcomeProgress(steps) : null);

	// What is kept: a post once seen (its read stops), and done once every needed step is.
	$effect(() => {
		const user = me;
		if (user && postedQ?.data === true) markWelcome(user, { posted: true });
	});
	$effect(() => {
		const user = me;
		if (user && verdict === 'done') markWelcome(user, { done: true });
	});

	function hide() {
		if (me) markWelcome(me, { hidden: true });
	}

	const canStart = $derived(forum.visibleCategories().some((c) => session.access.canStart(c)));
	function target(key: WelcomeStepKey, user: string): `/${string}` {
		switch (key) {
			case 'profile':
				return userUrl(user) as `/${string}`;
			case 'rules':
				return '/rules';
			case 'follow':
				return '/categories';
			case 'post':
				return canStart ? '/new' : listUrl('latest', settings);
			case 'push':
				return '/notifications';
		}
	}
	const ICONS = {
		profile: UserRoundPenIcon,
		rules: ScrollTextIcon,
		follow: TagIcon,
		post: PenLineIcon,
		push: SmartphoneIcon
	} as const;

	const num = (n: number) => formatNumber(n, i18n.locale);
	const classic = $derived(pageLayout.shell === 'classic');
	const progressText = $derived(
		progress
			? $_('welcome.progress', { values: { done: num(progress.done), total: num(progress.total) } })
			: ''
	);
	const pct = $derived(progress?.total ? Math.round((progress.done / progress.total) * 100) : 0);
</script>

{#if me && verdict === 'show' && steps && progress}
	<section
		class={cn(
			'@container overflow-hidden border border-border bg-card',
			classic ? 'rounded-md' : 'rounded-xl',
			spot === 'main' && 'mb-6'
		)}
		aria-labelledby="welcome-title"
		data-testid="welcome-checklist"
	>
		<header
			class={cn(
				'flex items-start gap-3',
				classic ? 'bg-primary px-4 py-2 text-primary-foreground' : 'px-4 pt-4'
			)}
		>
			<div class="min-w-0 flex-1">
				<h2 id="welcome-title" class={cn('font-semibold', classic ? 'text-[15px]' : 'text-base')}>
					{$_('welcome.title')}
				</h2>
				{#if !classic}
					<p class="text-sm text-muted-foreground">{$_('welcome.intro')}</p>
				{/if}
			</div>
			<Button
				variant="ghost"
				size="sm"
				class={cn(
					'-me-2 shrink-0',
					classic &&
						'text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground'
				)}
				aria-label={$_('welcome.hide_label')}
				onclick={hide}
			>
				{$_('welcome.hide')}
			</Button>
		</header>
		<div class="px-4 pt-3 pb-4">
			<div class="flex items-center gap-3">
				<div
					class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
					role="progressbar"
					aria-label={$_('welcome.title')}
					aria-valuemin={0}
					aria-valuemax={progress.total}
					aria-valuenow={progress.done}
					aria-valuetext={progressText}
				>
					<div class="h-full rounded-full bg-primary transition-all" style:width="{pct}%"></div>
				</div>
				<p
					class="shrink-0 text-xs text-muted-foreground tabular-nums"
					data-testid="welcome-progress"
				>
					{progressText}
				</p>
			</div>
			<ol class="m-0 mt-3 grid list-none gap-1 p-0 @xl:grid-cols-2 @xl:gap-x-3">
				{#each steps as step (step.key)}
					{@const Icon = ICONS[step.key]}
					<li>
						<a
							href={href(target(step.key, me))}
							class="group flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
							data-testid="welcome-step-{step.key}"
							data-done={step.done ? 'true' : 'false'}
						>
							<span
								class={cn(
									'flex size-8 shrink-0 items-center justify-center rounded-full',
									step.done
										? 'bg-primary text-primary-foreground'
										: 'bg-muted text-muted-foreground'
								)}
								aria-hidden="true"
							>
								{#if step.done}
									<CheckIcon class="size-4" />
								{:else}
									<Icon class="size-4" />
								{/if}
							</span>
							<span class="min-w-0 flex-1">
								<span class={cn(step.done && 'text-muted-foreground')}>
									{$_(`welcome.step_${step.key}`)}
								</span>
								<span class="sr-only">
									({step.done ? $_('welcome.done') : $_('welcome.not_done')})
								</span>
							</span>
							{#if step.optional}
								<span
									class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
								>
									{$_('welcome.optional')}
								</span>
							{/if}
							<ChevronRightIcon
								class="size-4 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100 rtl:-scale-x-100"
								aria-hidden="true"
							/>
						</a>
					</li>
				{/each}
			</ol>
		</div>
	</section>
{/if}
