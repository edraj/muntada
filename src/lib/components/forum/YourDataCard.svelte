<!--
  "Your data" (round 2, feature 5), on the member's own profile page (one page for every
  layout), seen only by them:
  - Download my data: everything the forum keeps of them (forum/yourData.ts) as one JSON file
    made in the browser, with a progress line while it pages through their posts;
  - Delete my account: opens DeleteAccountDialog; refused here, with the reason, for staff (a
    moderator or admin, built-in or through a custom role) and while suspended.
  No props: it is the signed-in member's.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import UserRoundXIcon from '@lucide/svelte/icons/user-round-x';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber, pickText } from '$lib/format';
	import { deleteRefusal } from '$lib/forum/deleteAccount';
	import type { ExportProgress } from '$lib/forum/yourData';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import DeleteAccountDialog from './DeleteAccountDialog.svelte';

	const user = $derived(session.user?.shortname ?? '');
	// the name the wiped profile keeps, in the forum's own language (what most readers see)
	const deletedName = $derived(
		$_('yourdata.deleted_name', { locale: forum.settings?.default_locale ?? i18n.locale })
	);
	const refusal = $derived(
		deleteRefusal({
			role: session.role,
			moderatesAny: session.access.moderatesAny,
			suspended: session.suspended,
			globalAdmin: false // checked when the dialog opens (it costs a request)
		})
	);

	let progress = $state<ExportProgress | null>(null);
	let deleting = $state(false);

	const stepText = (p: ExportProgress) =>
		$_(`yourdata.step_${p.step}`, { values: { n: formatNumber(p.count, i18n.locale) } });

	async function download(): Promise<void> {
		if (progress || !user) return;
		progress = { step: 'account', count: 0 };
		try {
			const { exportFileName, exportScopes, exportText, gatherYourData } =
				await import('$lib/forum/yourData');
			const s = forum.settings;
			const file = await gatherYourData({
				user,
				scopes: exportScopes(session.access, forum.categories),
				categories: forum.categories,
				locale: i18n.locale,
				forum: {
					name: s ? pickText(s.name, i18n.locale) : '',
					address: new URL(href('/'), location.origin).href
				},
				link: (path) => new URL(href(path as `/${string}`), location.origin).href,
				onProgress: (p) => (progress = p)
			});
			const url = URL.createObjectURL(
				new Blob([exportText(file)], { type: 'application/json;charset=utf-8' })
			);
			const a = document.createElement('a');
			a.href = url;
			a.download = exportFileName(user, new Date());
			document.body.append(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
			const parts = [...new Set(file.incomplete.map((x) => x.part))];
			if (parts.length)
				toast.warning(
					$_('yourdata.downloaded_partial', {
						values: {
							parts: new Intl.ListFormat(i18n.locale).format(
								parts.map((p) => $_(`yourdata.part_${p}`))
							)
						}
					})
				);
			else toast.success($_('yourdata.downloaded'));
		} catch (err) {
			toast.error($_('yourdata.download_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			progress = null;
		}
	}
</script>

<section
	class="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-4"
	aria-labelledby="your-data-title"
	data-testid="your-data"
>
	<div class="flex flex-col gap-1">
		<h2 id="your-data-title" class="text-base font-semibold">{$_('yourdata.title')}</h2>
		<p class="text-sm text-muted-foreground">{$_('yourdata.hint')}</p>
	</div>

	<div class="flex flex-col gap-2">
		<p class="text-sm">{$_('yourdata.download_hint')}</p>
		<div class="flex flex-wrap items-center gap-3">
			<Button
				variant="outline"
				size="sm"
				disabled={!!progress}
				aria-busy={!!progress || undefined}
				onclick={download}
				data-testid="download-my-data"
			>
				<DownloadIcon aria-hidden="true" />
				{$_('yourdata.download')}
			</Button>
			<p class="text-sm text-muted-foreground tabular-nums" role="status">
				{progress ? stepText(progress) : ''}
			</p>
		</div>
	</div>

	<div class="flex flex-col gap-2 border-t border-border pt-4">
		<p class="text-sm">{$_('yourdata.delete_hint', { values: { name: deletedName } })}</p>
		{#if refusal}
			<p class="text-sm text-muted-foreground" data-testid="delete-account-refused">
				{$_(`yourdata.refused_${refusal}`)}
			</p>
		{:else}
			<Button
				variant="destructive"
				size="sm"
				class="self-start"
				onclick={() => (deleting = true)}
				data-testid="delete-my-account"
			>
				<UserRoundXIcon aria-hidden="true" />
				{$_('yourdata.delete')}
			</Button>
			<DeleteAccountDialog bind:open={deleting} {user} name={deletedName} />
		{/if}
	</div>
</section>
