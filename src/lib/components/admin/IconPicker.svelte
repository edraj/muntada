<!--
  A curated lucide icon picker for categories and post types. The stored value is the lucide
  name (e.g. "circle-help"); every name here is one the front office draws (categoryIcons;
  IconPicker.test.ts checks it).
  Props: value ($bindable string, '' = no icon), name (radio group name), legend (translated).
  Module exports: ICON_NAMES, iconFor(name) → the icon component or null.
-->
<script lang="ts" module>
	import BellIcon from '@lucide/svelte/icons/bell';
	import BookOpenIcon from '@lucide/svelte/icons/book-open';
	import BriefcaseIcon from '@lucide/svelte/icons/briefcase';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import CameraIcon from '@lucide/svelte/icons/camera';
	import CircleQuestionMarkIcon from '@lucide/svelte/icons/circle-question-mark';
	import CodeIcon from '@lucide/svelte/icons/code';
	import CoffeeIcon from '@lucide/svelte/icons/coffee';
	import FlagIcon from '@lucide/svelte/icons/flag';
	import FolderIcon from '@lucide/svelte/icons/folder';
	import Gamepad2Icon from '@lucide/svelte/icons/gamepad-2';
	import GiftIcon from '@lucide/svelte/icons/gift';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import GraduationCapIcon from '@lucide/svelte/icons/graduation-cap';
	import HashIcon from '@lucide/svelte/icons/hash';
	import HeartIcon from '@lucide/svelte/icons/heart';
	import ImageIcon from '@lucide/svelte/icons/image';
	import LightbulbIcon from '@lucide/svelte/icons/lightbulb';
	import MegaphoneIcon from '@lucide/svelte/icons/megaphone';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import NewspaperIcon from '@lucide/svelte/icons/newspaper';
	import PaletteIcon from '@lucide/svelte/icons/palette';
	import RocketIcon from '@lucide/svelte/icons/rocket';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import StarIcon from '@lucide/svelte/icons/star';
	import TrophyIcon from '@lucide/svelte/icons/trophy';
	import UsersIcon from '@lucide/svelte/icons/users';
	import WrenchIcon from '@lucide/svelte/icons/wrench';

	const ICONS = {
		'message-square': MessageSquareIcon,
		'circle-help': CircleQuestionMarkIcon,
		megaphone: MegaphoneIcon,
		'book-open': BookOpenIcon,
		lightbulb: LightbulbIcon,
		briefcase: BriefcaseIcon,
		code: CodeIcon,
		users: UsersIcon,
		calendar: CalendarIcon,
		newspaper: NewspaperIcon,
		'graduation-cap': GraduationCapIcon,
		globe: GlobeIcon,
		heart: HeartIcon,
		star: StarIcon,
		sparkles: SparklesIcon,
		image: ImageIcon,
		camera: CameraIcon,
		'gamepad-2': Gamepad2Icon,
		coffee: CoffeeIcon,
		gift: GiftIcon,
		wrench: WrenchIcon,
		palette: PaletteIcon,
		rocket: RocketIcon,
		trophy: TrophyIcon,
		hash: HashIcon,
		flag: FlagIcon,
		shield: ShieldIcon,
		bell: BellIcon,
		folder: FolderIcon
	} as const;

	export const ICON_NAMES = Object.keys(ICONS) as (keyof typeof ICONS)[];

	export function iconFor(name: string): (typeof ICONS)[keyof typeof ICONS] | null {
		return Object.hasOwn(ICONS, name) ? ICONS[name as keyof typeof ICONS] : null;
	}
</script>

<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BanIcon from '@lucide/svelte/icons/ban';
	import { cn } from '$lib/utils';

	interface Props {
		value: string;
		name: string;
		legend: string;
	}

	let { value = $bindable(), name, legend }: Props = $props();

	// a stored icon outside the curated list stays selectable, shown by name
	const extra = $derived(value && !iconFor(value) ? value : null);

	const tile =
		'flex size-9 cursor-pointer items-center justify-center rounded-md border transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50';
</script>

<fieldset class="flex flex-col gap-2">
	<legend class="mb-2 text-sm font-medium">{legend}</legend>
	<div class="flex flex-wrap gap-1.5">
		<label
			class={cn(
				tile,
				!value ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'
			)}
			title={$_('customize.icon_none')}
		>
			<input type="radio" class="sr-only" {name} checked={!value} onchange={() => (value = '')} />
			<BanIcon class="size-4" aria-hidden="true" />
			<span class="sr-only">{$_('customize.icon_none')}</span>
		</label>
		{#each ICON_NAMES as icon (icon)}
			{@const Icon = ICONS[icon]}
			<label
				class={cn(
					tile,
					value === icon
						? 'border-primary bg-primary/10 text-primary'
						: 'border-border hover:bg-muted'
				)}
				title={icon}
			>
				<input
					type="radio"
					class="sr-only"
					{name}
					value={icon}
					checked={value === icon}
					onchange={() => (value = icon)}
				/>
				<Icon class="size-4" aria-hidden="true" />
				<span class="sr-only">{icon}</span>
			</label>
		{/each}
		{#if extra}
			<label class={cn(tile, 'w-auto border-primary bg-primary/10 px-2 text-xs text-primary')}>
				<input type="radio" class="sr-only" {name} checked onchange={() => (value = extra)} />
				<span dir="ltr">{extra}</span>
			</label>
		{/if}
	</div>
</fieldset>
