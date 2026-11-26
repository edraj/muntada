<!--
  Follow / Following on a category's page (every layout's ListHeading, beside Mute) and on a
  tag's page (round 2): the threads started there from then on join the member's Following list,
  and with the follow plugin (features.follow_alerts) each one brings a notification, which its
  title then promises. Members only, and only once "Update forum" brought category and tag
  follows (the follow_topics_ready marker): before that it draws nothing. Following a muted
  category unmutes it (muting one unfollows it: mutes.setMuted).
  Props: kind ('category' | 'tag'), target (the category's key or the tag), name (how the
  confirmation names it), size? ('default' | 'sm'), class?.
-->
<script lang="ts">
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BellPlusIcon from '@lucide/svelte/icons/bell-plus';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import { Button } from '$lib/components/ui/button';
	import { isolate } from '$lib/forum/badges/display';
	import {
		cachedFollowTopicsState,
		cachedTopicFollows,
		followTopic,
		followsTopic,
		unfollowTopic
	} from '$lib/forum/followTopics';
	import type { TopicKind } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		kind: TopicKind;
		target: string;
		name: string;
		size?: 'default' | 'sm';
		class?: string;
	}

	let { kind, target, name, size = 'default', class: className }: Props = $props();

	const me = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	// each cached read in a derived of its own (see mutes.svelte.ts #query)
	const readyQ = $derived(me ? cachedFollowTopicsState() : null);
	const ready = $derived(readyQ?.data === 'ready');
	const followsQ = $derived(me && ready ? cachedTopicFollows(me) : null);
	const stored = $derived(
		followsQ?.data ? followsTopic(followsQ.data, kind, target) : followsQ?.error ? false : null
	);
	/** What the member asked for while it is saved. */
	let want = $state<boolean | null>(null);
	const following = $derived(want ?? stored);
	const alerts = $derived(forum.settings?.features.follow_alerts === true ? '_alerts' : '');

	async function toggle(): Promise<void> {
		const user = me;
		if (!user || following === null || want !== null) return;
		const next = !following;
		want = next;
		const t = get(_);
		try {
			if (next && kind === 'category' && mutes.mutes(target))
				await mutes.setMuted(target, false, name);
			if (next) await followTopic(user, kind, target);
			else await unfollowTopic(user, kind, target);
			await followsQ?.refresh();
			toast.success(
				t(next ? 'followtopics.followed' : 'followtopics.unfollowed', {
					values: { name: isolate(name) }
				}),
				next ? { description: t(`followtopics.followed_hint${alerts}`) } : undefined
			);
		} catch (e) {
			toast.error(t('followtopics.failed'), {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			want = null;
		}
	}
</script>

{#if me && ready}
	<Button
		variant="outline"
		{size}
		class={className}
		disabled={following === null || want !== null}
		aria-busy={want !== null || undefined}
		title={following === null
			? undefined
			: $_(`followtopics.${following ? 'unfollow' : 'follow'}_${kind}_hint${alerts}`)}
		onclick={toggle}
		data-testid="follow-topic"
	>
		{#if following}
			<BellRingIcon aria-hidden="true" />
			{$_('followtopics.following')}
		{:else}
			<BellPlusIcon aria-hidden="true" />
			{$_('followtopics.follow')}
		{/if}
	</Button>
{/if}
