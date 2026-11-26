<!--
  A person's member tags as small coloured chips (member tags spec, "Screens"): the tags stored
  in their /badges entry, plus Author when `author` (they started this thread), in display order
  (role tag, Author, then the rest in settings order). At most `max` chips, then a "+N" button
  whose tooltip lists the rest (on hover, keyboard focus, a click or a tap; a tap elsewhere or
  Escape closes it). Nothing while the badges load, and nothing for a person without tags (a
  failed read still shows Author). Each chip is a MemberTagChip (text on its own tinted
  background, at least 4.5:1 in the current light or dark scheme).
  Props: user (shortname), author? (false), max? (3; posts show 3, the profile and the mention
  card everything), describes? (an id for a hidden list of every tag name, so the author link
  can point `aria-describedby` at it and screen readers hear "bob, Mod, Author, Sponsor"),
  class?.
  A page that primes the badges of its posts' authors in one query (primeBadges) calls
  setMemberTagsGate during init: the chips below it wait until it has, then read the primed
  cache instead of sending one query each.
-->
<script lang="ts" module>
	import { getContext, setContext } from 'svelte';

	const GATE = Symbol('member-tags-gate');

	export interface MemberTagsGate {
		/** The page has primed its authors' badges: chips may read the cache. */
		readonly open: boolean;
	}

	/** Holds the chips of this component's subtree until `gate.open` (see above). */
	export function setMemberTagsGate(gate: MemberTagsGate): void {
		setContext(GATE, gate);
	}
</script>

<script lang="ts">
	import { _ } from 'svelte-i18n';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import { formatNumber } from '$lib/format';
	import { nameSeparator, tagName, tagNames } from '$lib/forum/badges/display';
	import { cachedBadges } from '$lib/forum/badges/public';
	import { displayTags, splitTags } from '$lib/forum/badges/rules';
	import { i18n } from '$lib/i18n';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import MemberTagChip from './MemberTagChip.svelte';

	interface Props {
		user: string;
		author?: boolean;
		max?: number;
		describes?: string;
		class?: string;
	}

	let { user, author = false, max = 3, describes, class: className }: Props = $props();

	const gate = getContext<MemberTagsGate | undefined>(GATE);
	const badges = $derived(!user || (gate && !gate.open) ? null : cachedBadges(user));
	// Stored keys; a failed read still shows Author (it is never stored), a load in flight nothing.
	const stored = $derived(badges?.data ?? (badges?.error ? [] : null));
	const tags = $derived(
		stored
			? displayTags({ stored, isAuthor: author, order: forum.settings?.member_tags ?? [] })
			: []
	);
	const split = $derived(splitTags(tags, max));

	let moreOpen = $state(false);
</script>

{#if split.shown.length}
	<span
		class={cn('inline-flex max-w-full min-w-0 flex-wrap items-center gap-1', className)}
		data-testid="member-tags"
	>
		{#each split.shown as tag, i (i)}
			<MemberTagChip {tag} />
		{/each}
		{#if split.rest.length}
			<Tooltip.Provider delayDuration={300}>
				<Tooltip.Root bind:open={moreOpen} disableCloseOnTriggerClick>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<!-- a click or tap opens it too (touch never opens a tooltip on its own); the
							     count is laid out left to right, so Arabic reads "+2", not "2+" -->
							<button
								{...props}
								type="button"
								dir="ltr"
								class="inline-flex h-5 items-center rounded-md border border-border px-1.5 text-xs leading-none font-medium text-muted-foreground tabular-nums outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
								aria-label={$_('common.more_tags', {
									values: {
										count: split.rest.length,
										n: formatNumber(split.rest.length, i18n.locale)
									}
								})}
								data-testid="member-tags-more"
								onclick={() => (moreOpen = true)}
							>
								+{formatNumber(split.rest.length, i18n.locale)}
							</button>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content>
						<!-- each name isolated: an Arabic name must not turn an English list around -->
						<span
							>{#each split.rest as tag, i (i)}{#if i}{nameSeparator(i18n.locale)}{/if}<bdi
									>{tagName(tag, i18n.locale)}</bdi
								>{/each}</span
						>
					</Tooltip.Content>
				</Tooltip.Root>
			</Tooltip.Provider>
		{/if}
	</span>
{/if}
{#if describes}
	<span id={describes} hidden>{tagNames(tags, i18n.locale)}</span>
{/if}
