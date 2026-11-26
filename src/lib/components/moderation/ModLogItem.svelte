<!--
  One moderation log entry, as the log page and a member's moderation history draw it: the
  action, the post it was about (a link to it while it is a post's place: a deleted or rejected
  one has none), who did it, whom it was about (unless `member` is false: the history is about
  one member already), when, the reason, and the action's details (a move's categories, a role
  change's roles, a suspension's end, a duplicate's original, an automatic close's days).
  Props: entry (ModLogEntry), member? (true).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LockKeyholeIcon from '@lucide/svelte/icons/lock-keyhole';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { formatDateTime, formatNumber, formatRelative, pickText } from '$lib/format';
	import type { ModAction, ModLogEntry } from '$lib/forum/modlog';
	import { getConfig } from '$lib/config';
	import { i18n } from '$lib/i18n';
	import { duplicateOf } from '$lib/model/duplicates';
	import { isServiceAccount } from '$lib/model/names';
	import { parsePostSubpath, threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';

	let { entry, member = true }: { entry: ModLogEntry; member?: boolean } = $props();

	/** Actions after which the post is not at its target any more. */
	const GONE: readonly ModAction[] = ['delete', 'reject'];
	const ROLES = ['member', 'moderator', 'admin', 'anonymous'];

	const link = $derived.by(() => {
		const t = entry.target;
		if (!t || GONE.includes(entry.action)) return null;
		const at = parsePostSubpath(t.subpath);
		if (!at) return null;
		const url =
			at.thread === null
				? threadUrl({ category: at.category, shortname: t.shortname })
				: `${threadUrl({ category: at.category, shortname: at.thread })}#${encodeURIComponent(t.shortname)}`;
		return href(url as `/${string}`);
	});
	const catName = (key: unknown) => {
		if (typeof key !== 'string' || !key) return '';
		const c = forum.category(key);
		return (c && pickText(c.name, i18n.locale)) || key;
	};
	const roleName = (r: unknown) =>
		typeof r === 'string' && ROLES.includes(r) ? $_(`modlog.role_${r}`) : '';
	const until = $derived.by(() => {
		const u = entry.detail.until;
		return typeof u === 'number' && u > 0 ? formatDateTime(new Date(u), i18n.locale) : '';
	});
	/** How many records that weren't posts a reject removed (removeMalformed). */
	const malformed = $derived(
		typeof entry.detail.malformed === 'number' && entry.detail.malformed > 0
			? Math.floor(entry.detail.malformed)
			: 0
	);
	/** The original a duplicate mark pointed at (round 3), as the entry keeps it. */
	const original = $derived(
		entry.action === 'duplicate' || entry.action === 'not_duplicate'
			? duplicateOf(entry.detail.of)
			: null
	);
	const kind = $derived(
		entry.detail.kind === 'reply' ? 'reply' : entry.detail.kind === 'thread' ? 'thread' : null
	);
	/** A lock auto-close made (model/autoClose.ts): after how many days without new posts. */
	const autoDays = $derived(
		entry.action === 'lock' &&
			entry.detail.auto === true &&
			typeof entry.detail.days === 'number' &&
			entry.detail.days > 0
			? Math.floor(entry.detail.days)
			: 0
	);
</script>

<div class="flex flex-col gap-1 text-sm" data-testid="modlog-entry" data-action={entry.action}>
	<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
		<Badge
			variant={['ban', 'suspend', 'delete', 'reject', 'warn'].includes(entry.action)
				? 'destructive'
				: 'secondary'}
		>
			{$_(`modlog.action_${entry.action}`)}
		</Badge>
		{#if kind}
			<span class="text-xs text-muted-foreground">{$_(`modlog.kind_${kind}`)}</span>
		{/if}
		{#if entry.title}
			{#if link}
				<a href={link} class="min-w-0 font-medium text-foreground hover:underline" dir="auto"
					><bdi>{entry.title}</bdi></a
				>
			{:else}
				<span class="min-w-0 font-medium text-foreground" dir="auto"><bdi>{entry.title}</bdi></span>
			{/if}
		{/if}
		{#if entry.private}
			<span class="inline-flex items-center gap-1 text-xs text-muted-foreground">
				<LockKeyholeIcon class="size-3.5" aria-hidden="true" />{$_('modlog.private_entry')}
			</span>
		{/if}
	</div>
	<div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
		<span>{$_('modlog.by')}</span>
		{#if isServiceAccount(entry.actor, getConfig().space)}
			<!-- the forum's scheduler (an expired suspension's lift): no member to link to -->
			<span class="text-xs font-medium text-foreground">{$_('scheduled.system_actor')}</span>
		{:else}
			<UserLink user={entry.actor} class="text-xs" />
		{/if}
		{#if member && entry.member}
			<span>·</span>
			<span>{$_('modlog.about')}</span>
			<UserLink user={entry.member} class="text-xs" />
		{/if}
		<span>·</span>
		<time datetime={entry.at.toISOString()} title={formatDateTime(entry.at, i18n.locale)}>
			{formatRelative(entry.at, i18n.locale)}
		</time>
	</div>
	{#if entry.action === 'move' && (entry.detail.from || entry.detail.to)}
		<p class="text-xs text-muted-foreground">
			{$_('modlog.moved_from_to', {
				values: { from: catName(entry.detail.from), to: catName(entry.detail.to) }
			})}
		</p>
	{/if}
	{#if entry.action === 'role' && (roleName(entry.detail.from) || roleName(entry.detail.to))}
		<p class="text-xs text-muted-foreground">
			{$_('modlog.role_from_to', {
				values: { from: roleName(entry.detail.from), to: roleName(entry.detail.to) }
			})}
		</p>
	{/if}
	{#if original}
		<p class="text-xs text-muted-foreground">
			<a href={href(threadUrl(original) as `/${string}`)} class="hover:underline" dir="auto"
				><bdi
					>{$_('duplicates.log_of', {
						values: { title: original.title || original.shortname }
					})}</bdi
				></a
			>
		</p>
	{/if}
	{#if until}
		<p class="text-xs text-muted-foreground">{$_('modlog.until', { values: { date: until } })}</p>
	{/if}
	{#if autoDays}
		<p class="text-xs text-muted-foreground" data-testid="modlog-auto-close">
			{$_('autoclose.modlog_detail', {
				values: { count: autoDays, n: formatNumber(autoDays, i18n.locale) }
			})}
		</p>
	{/if}
	{#if entry.action === 'reject' && malformed > 0}
		<p class="text-xs text-muted-foreground">
			{$_('modlog.malformed_removed', {
				values: { count: malformed, n: formatNumber(malformed, i18n.locale) }
			})}
		</p>
	{/if}
	{#if entry.reason}
		<p class="text-sm break-words text-foreground/90" dir="auto">
			<span class="font-medium">{$_('modlog.reason')}:</span>
			{entry.reason}
		</p>
	{/if}
</div>
