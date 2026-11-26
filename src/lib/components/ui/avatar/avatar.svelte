<script lang="ts">
	import { Avatar as AvatarPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		loadingStatus = $bindable('loading'),
		size = 'default',
		class: className,
		...restProps
	}: AvatarPrimitive.RootProps & {
		size?: 'default' | 'sm' | 'lg' | 'xl';
	} = $props();
</script>

<AvatarPrimitive.Root
	bind:ref
	bind:loadingStatus
	data-slot="avatar"
	data-size={size}
	class={cn(
		'group/avatar relative flex shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken dark:after:mix-blend-lighten',
		// plain size classes, not data-[size=…] variants: a variant outranks a caller's `size-*`
		// class, which then never applied (the phone tab bar's 20px avatar drew at 24px)
		size === 'xl' ? 'size-20' : size === 'lg' ? 'size-10' : size === 'sm' ? 'size-6' : 'size-8',
		className
	)}
	{...restProps}
/>
