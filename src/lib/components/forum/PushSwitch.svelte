<!--
  "Notifications on this device" (round 2, feature 12): the switch that turns phone notifications
  on and off for this browser, on the notifications page (shared by every layout). Shown to a
  signed-in member when Montada's push plugin answers with its key, the browser has Web Push and
  the forum was updated; an iPhone or iPad not running the forum from its home screen gets the
  hint to add it there instead, and an admin of a forum not updated yet the "Update forum" line.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import SmartphoneIcon from '@lucide/svelte/icons/smartphone';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import { Switch } from '$lib/components/ui/switch';
	import { montadaPushKey } from '$lib/dmart/client';
	import {
		PushRefused,
		cachedPushState,
		deviceState,
		disablePush,
		enablePush,
		needsHomeScreen,
		pushSupported,
		type DeviceState
	} from '$lib/forum/push';
	import { href } from '$lib/nav';
	import { session } from '$lib/state/session.svelte';

	const me = $derived(session.user?.shortname ?? null);
	const supported = pushSupported();
	const homeScreen = !supported && needsHomeScreen();
	const ready = $derived(cachedPushState());

	/** The forum's VAPID key; null when Montada's push plugin doesn't answer. */
	let key = $state<string | null>(null);
	let device = $state<DeviceState | null>(null);
	let busy = $state(false);

	// the key route answers members only: asked again for whoever signs in
	$effect(() => {
		const user = me;
		key = null;
		device = null;
		if (!user) return;
		void montadaPushKey().then((k) => {
			if (me === user) key = k;
		});
	});

	$effect(() => {
		const user = me;
		const k = key;
		if (!user || !k || !supported || ready.data !== 'ready') return;
		untrack(() => {
			deviceState(user, k).then(
				(s) => {
					if (me === user && key === k && !busy) device = s;
				},
				(e) => {
					console.warn('montada: phone notifications', e);
					if (me === user) device = 'off';
				}
			);
		});
	});

	function failed(titleKey: string, e: unknown) {
		toast.error($_(titleKey), { description: e instanceof Error ? e.message : String(e) });
	}

	function set(on: boolean) {
		const user = me;
		const k = key;
		if (!user || !k || busy || device === null || device === 'blocked') return;
		if (on === (device === 'on')) return;
		if (on) {
			// asked first, by the click itself: browsers ask only in answer to one
			const asked = Notification.requestPermission();
			busy = true;
			void (async () => {
				try {
					await enablePush(user, k, await asked);
					device = 'on';
					toast.success($_('push.turned_on'));
				} catch (e) {
					if (e instanceof PushRefused && e.reason === 'denied') {
						device = Notification.permission === 'denied' ? 'blocked' : 'off';
						toast.error($_('push.denied'));
					} else failed('push.failed_on', e);
				} finally {
					busy = false;
				}
			})();
			return;
		}
		busy = true;
		void (async () => {
			try {
				await disablePush(user);
				device = 'off';
				toast.success($_('push.turned_off'));
			} catch (e) {
				failed('push.failed_off', e);
			} finally {
				busy = false;
			}
		})();
	}
</script>

{#if me && key}
	{#if ready.data === 'ready' && supported}
		<section
			class="flex items-start justify-between gap-4 rounded-lg border border-border p-4"
			aria-labelledby="push-device-title"
			data-testid="push-device"
		>
			<div class="flex min-w-0 items-start gap-3">
				<BellRingIcon class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
				<div class="flex min-w-0 flex-col gap-1">
					<h2 id="push-device-title" class="text-sm font-semibold">{$_('push.title')}</h2>
					<p class="text-sm text-muted-foreground">{$_('push.description')}</p>
					{#if device === 'blocked'}
						<p class="text-sm text-destructive" role="status">{$_('push.blocked')}</p>
					{:else if device === 'on'}
						<p class="text-xs text-muted-foreground" role="status">{$_('push.on')}</p>
					{/if}
				</div>
			</div>
			<Switch
				class="mt-1"
				aria-label={$_('push.switch_label')}
				disabled={busy || device === null || device === 'blocked'}
				bind:checked={() => device === 'on', set}
			/>
		</section>
	{:else if ready.data === 'ready' && homeScreen}
		<p
			class="flex items-start gap-2 rounded-lg border border-border p-4 text-sm text-muted-foreground"
			data-testid="push-ios-hint"
		>
			<SmartphoneIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			<span>{$_('push.ios_hint')}</span>
		</p>
	{:else if ready.data === 'needs_update' && session.isAdmin}
		<p class="flex items-start gap-2 text-sm text-muted-foreground" data-testid="push-needs-update">
			<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			<span>
				{$_('push.needs_update')}
				<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
					{$_('push.needs_update_link')}
				</a>
			</span>
		</p>
	{/if}
{/if}
