<!--
  Read-only block of a post's custom field values, in the post type's field order.
  Renders nothing when no field has a value. URL values link only when they are http(s).
  Props: postType, values.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import { formatNumber, pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { PostType, PostTypeField } from '$lib/model/types';

	interface Props {
		postType: PostType;
		values: Record<string, unknown>;
	}

	let { postType, values }: Props = $props();

	type Shown = { field: PostTypeField; text: string; href: string | null };

	function safeHref(v: string): string | null {
		try {
			const u = new URL(v);
			return /^https?:$/.test(u.protocol) ? u.href : null;
		} catch {
			return null;
		}
	}

	function formatDate(v: string): string {
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
		if (!m) return v;
		// A date-only value is a calendar day: build it in local time, never via UTC.
		const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
		return new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
			dateStyle: 'medium'
		}).format(d);
	}

	function show(field: PostTypeField, v: unknown): Shown | null {
		if (v === undefined || v === null || v === '') return null;
		switch (field.type) {
			case 'boolean':
				return typeof v === 'boolean'
					? { field, text: $_(v ? 'post.yes' : 'post.no'), href: null }
					: null;
			case 'number':
				return typeof v === 'number'
					? { field, text: formatNumber(v, i18n.locale), href: null }
					: { field, text: String(v), href: null };
			case 'select': {
				const opt = field.options?.find((o) => o.value === v);
				return {
					field,
					text: opt ? pickText(opt.label, i18n.locale) || opt.value : String(v),
					href: null
				};
			}
			case 'date':
				return { field, text: formatDate(String(v)), href: null };
			case 'url':
				return { field, text: String(v), href: safeHref(String(v)) };
			default:
				return { field, text: String(v), href: null };
		}
	}

	const rows = $derived(
		postType.fields.map((f) => show(f, values?.[f.key])).filter((r): r is Shown => r !== null)
	);
</script>

{#if rows.length}
	<dl
		class="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-5 gap-y-2 rounded-[10px] border border-border bg-background px-4 py-3 text-sm"
	>
		{#each rows as row (row.field.key)}
			<dt class="font-medium text-muted-foreground">
				{pickText(row.field.label, i18n.locale) || row.field.key}
			</dt>
			<dd
				class="min-w-0 break-words text-foreground"
				class:whitespace-pre-line={row.field.type === 'textarea'}
				dir="auto"
			>
				{#if row.href}
					<a
						href={row.href}
						rel="nofollow noopener noreferrer"
						target="_blank"
						class="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
					>
						<span class="truncate">{row.text}</span>
						<ExternalLinkIcon class="size-3.5 shrink-0" aria-hidden="true" />
					</a>
				{:else}
					{row.text}
				{/if}
			</dd>
		{/each}
	</dl>
{/if}
