<!--
  Reactions on one post: one chip per configured kind (settings.features.reaction_kinds) with its
  count, and who reacted in a tooltip (reactions are public). Members who can interact in the
  tier toggle their own reaction. Hidden when settings.features.reactions is off.
  Every bar of a thread reads one shared cache entry (one query per thread, see threadReactions),
  and the chips share the page's one tooltip (ReactionTooltip; a bar on a page without one
  renders its own).
  Props: post (the thread's or reply's PostRef), category (the thread's, as catOf gives it), omit?
  (kinds not drawn here: a layout that draws them elsewhere, as Jawab's helpful vote).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import ReactionTooltip, { createReactionTether, reactionTooltip } from './ReactionTooltip.svelte';
	import { formatNumber } from '$lib/format';
	import { reactionsOf, setReaction, summarize, threadReactions } from '$lib/forum/reactions';
	import { i18n } from '$lib/i18n';
	import type { CategoryRef } from '$lib/model/access';
	import { reactionColorKey, reactionColorStyle } from '$lib/model/reactionColors';
	import { isBuiltinReactionKind } from '$lib/model/reactionIcons';
	import type { PostRef } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import ReactionIcon from './ReactionIcon.svelte';

	interface Props {
		post: PostRef;
		category: CategoryRef;
		omit?: readonly string[];
	}

	let { post, category, omit = [] }: Props = $props();

	const shared = reactionTooltip();
	const tether = shared ?? createReactionTether();

	const MAX_NAMES = 10;

	const enabled = $derived(forum.settings?.features.reactions === true);
	const kinds = $derived(
		(forum.settings?.features.reaction_kinds ?? []).filter((k) => !omit.includes(k))
	);
	const reactions = $derived(enabled ? threadReactions(post) : null);
	const me = $derived(session.user?.shortname ?? null);
	const canReact = $derived(me !== null && session.access.canInteract(category));

	/** kind → the state of my reaction while a toggle is being saved (shown at once). */
	let saving = $state<Record<string, boolean>>({});

	const rows = $derived(
		summarize(reactionsOf(reactions?.data, post), me, kinds).map((r) => {
			const want = Object.hasOwn(saving, r.kind) ? saving[r.kind] : undefined;
			if (want === undefined || want === r.mine || me === null) return r;
			const users = want ? [...r.users, me] : r.users.filter((u) => u !== me);
			return { ...r, mine: want, count: users.length, users };
		})
	);
	const visible = $derived(rows.filter((r) => canReact || r.count > 0));

	/** A built-in kind's translated name; a custom kind is named by its identifier. */
	function label(kind: string): string {
		return isBuiltinReactionKind(kind) ? $_(`engage.kind_${kind}`) : kind;
	}

	function who(kind: string, users: string[]): string {
		if (!users.length) return label(kind);
		const shown = users.slice(0, MAX_NAMES).join(i18n.locale === 'ar' ? '، ' : ', ');
		const more = users.length - MAX_NAMES;
		const list =
			more > 0
				? $_('engage.and_more', {
						values: { users: shown, count: more, n: formatNumber(more, i18n.locale) }
					})
				: shown;
		return $_('engage.reacted_by', { values: { kind: label(kind), users: list } });
	}

	/** Whether the cached data already shows my reaction of `kind`. */
	function mineInData(kind: string): boolean {
		return reactionsOf(reactions?.data, post).some((r) => r.owner === me && r.kind === kind);
	}

	async function toggle(kind: string, mine: boolean) {
		if (!canReact || Object.hasOwn(saving, kind)) return;
		const want = !mine;
		saving = { ...saving, [kind]: want };
		try {
			// the chip says which way it goes: no read before the write
			await setReaction(post, kind, want);
			// refresh() may hand back a fetch that started before the write: then fetch once more.
			await reactions?.refresh();
			if (mineInData(kind) !== want) await reactions?.refresh();
		} catch (e) {
			toast.error($_('engage.react_failed'), {
				description: e instanceof Error ? e.message : String(e)
			});
		} finally {
			const next = { ...saving };
			delete next[kind];
			saving = next;
		}
	}
</script>

{#if enabled && visible.length}
	<div class="flex flex-wrap items-center gap-1.5" role="group" aria-label={$_('engage.reactions')}>
		{#each visible as r (r.kind)}
			{@const tint = r.mine
				? reactionColorStyle(reactionColorKey(r.kind, forum.settings?.features.reaction_colors))
				: undefined}
			<Tooltip.Trigger {tether} payload={who(r.kind, r.users)}>
				{#snippet child({ props })}
					<button
						{...props}
						type="button"
						class={cn(
							'inline-flex h-8 items-center gap-1.5 rounded-[7px] border px-2.5 text-[13px] font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
							tint
								? 'reaction-color border-(--reaction) bg-(--reaction)/10 text-foreground'
								: r.mine
									? 'border-primary bg-primary/10 text-foreground'
									: 'border-border bg-card text-foreground',
							canReact ? 'hover:bg-muted' : 'cursor-default'
						)}
						style={tint}
						aria-pressed={canReact ? r.mine : undefined}
						aria-disabled={!canReact || Object.hasOwn(saving, r.kind) ? true : undefined}
						aria-label={$_('engage.reaction_label', {
							values: { kind: label(r.kind), count: formatNumber(r.count, i18n.locale) }
						})}
						onclick={() => toggle(r.kind, r.mine)}
					>
						<ReactionIcon kind={r.kind} class={cn('size-4', r.mine && 'text-primary')} />
						{#if r.count > 0}
							<span class="tabular-nums">
								{formatNumber(r.count, i18n.locale)}
							</span>
						{/if}
					</button>
				{/snippet}
			</Tooltip.Trigger>
		{/each}
	</div>
	{#if !shared}
		<ReactionTooltip {tether} />
	{/if}
{/if}
