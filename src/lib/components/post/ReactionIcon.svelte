<!--
  A reaction kind's icon (decorative: the chip or count around it carries the name). The kind's
  icon comes from `icons` (default: the forum's features.reaction_icons), else its built-in
  default, else the placeholder (model/reactionIcons.ts). The one place the reaction icons are
  imported: every reaction surface and the admin picker draw through it.
  It draws in the kind's color from `colors` (default: the forum's features.reaction_colors), else
  its built-in default; a plain kind keeps the color around it (model/reactionColors.ts).
  Props: kind, icons?, colors?, class?.
  Module export: reactionIconComponent(key) → the lucide component of an icon key.
-->
<script lang="ts" module>
	import AwardIcon from '@lucide/svelte/icons/award';
	import BadgeCheckIcon from '@lucide/svelte/icons/badge-check';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import BrainIcon from '@lucide/svelte/icons/brain';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CloverIcon from '@lucide/svelte/icons/clover';
	import CoffeeIcon from '@lucide/svelte/icons/coffee';
	import CrownIcon from '@lucide/svelte/icons/crown';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import FaceAngryIcon from '@lucide/svelte/icons/face-angry';
	import FaceGrinningIcon from '@lucide/svelte/icons/face-grinning';
	import FaceNeutralIcon from '@lucide/svelte/icons/face-neutral';
	import FaceSlightlyFrowningIcon from '@lucide/svelte/icons/face-slightly-frowning';
	import FaceSlightlySmilingIcon from '@lucide/svelte/icons/face-slightly-smiling';
	import FlagIcon from '@lucide/svelte/icons/flag';
	import FlameIcon from '@lucide/svelte/icons/flame';
	import GemIcon from '@lucide/svelte/icons/gem';
	import GiftIcon from '@lucide/svelte/icons/gift';
	import HandHeartIcon from '@lucide/svelte/icons/hand-heart';
	import HandMetalIcon from '@lucide/svelte/icons/hand-metal';
	import HandshakeIcon from '@lucide/svelte/icons/handshake';
	import HeartIcon from '@lucide/svelte/icons/heart';
	import HourglassIcon from '@lucide/svelte/icons/hourglass';
	import LightbulbIcon from '@lucide/svelte/icons/lightbulb';
	import MessageCircleQuestionMarkIcon from '@lucide/svelte/icons/message-circle-question-mark';
	import PartyPopperIcon from '@lucide/svelte/icons/party-popper';
	import PuzzleIcon from '@lucide/svelte/icons/puzzle';
	import RocketIcon from '@lucide/svelte/icons/rocket';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import StarIcon from '@lucide/svelte/icons/star';
	import SunIcon from '@lucide/svelte/icons/sun';
	import TargetIcon from '@lucide/svelte/icons/target';
	import ThumbsDownIcon from '@lucide/svelte/icons/thumbs-down';
	import ThumbsUpIcon from '@lucide/svelte/icons/thumbs-up';
	import TrophyIcon from '@lucide/svelte/icons/trophy';
	import ZapIcon from '@lucide/svelte/icons/zap';
	import type { ReactionIconKey } from '$lib/model/reactionIcons';

	const ICONS: Record<ReactionIconKey, typeof StarIcon> = {
		'thumbs-up': ThumbsUpIcon,
		heart: HeartIcon,
		'face-grinning': FaceGrinningIcon,
		lightbulb: LightbulbIcon,
		sparkles: SparklesIcon,
		'face-slightly-frowning': FaceSlightlyFrowningIcon,
		'hand-heart': HandHeartIcon,
		'party-popper': PartyPopperIcon,
		'thumbs-down': ThumbsDownIcon,
		'face-slightly-smiling': FaceSlightlySmilingIcon,
		'face-neutral': FaceNeutralIcon,
		'face-angry': FaceAngryIcon,
		star: StarIcon,
		flame: FlameIcon,
		zap: ZapIcon,
		rocket: RocketIcon,
		'circle-check': CircleCheckIcon,
		eye: EyeIcon,
		brain: BrainIcon,
		trophy: TrophyIcon,
		award: AwardIcon,
		crown: CrownIcon,
		gem: GemIcon,
		target: TargetIcon,
		bookmark: BookmarkIcon,
		coffee: CoffeeIcon,
		gift: GiftIcon,
		handshake: HandshakeIcon,
		'hand-metal': HandMetalIcon,
		'badge-check': BadgeCheckIcon,
		'message-circle-question-mark': MessageCircleQuestionMarkIcon,
		flag: FlagIcon,
		hourglass: HourglassIcon,
		puzzle: PuzzleIcon,
		clover: CloverIcon,
		sun: SunIcon
	};

	export function reactionIconComponent(key: ReactionIconKey): typeof StarIcon {
		return ICONS[key];
	}
</script>

<script lang="ts">
	import { reactionColorKey, reactionColorStyle } from '$lib/model/reactionColors';
	import { reactionIconKey } from '$lib/model/reactionIcons';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		kind: string;
		icons?: Readonly<Record<string, string>> | null;
		colors?: Readonly<Record<string, string>> | null;
		class?: string;
	}

	let { kind, icons, colors, class: className = 'size-4' }: Props = $props();

	const Icon = $derived(
		ICONS[
			reactionIconKey(kind, icons === undefined ? forum.settings?.features.reaction_icons : icons)
		]
	);
	// the inline color beats a text color the caller gives (a plain kind keeps that one)
	const tint = $derived(
		reactionColorStyle(
			reactionColorKey(
				kind,
				colors === undefined ? forum.settings?.features.reaction_colors : colors
			)
		)
	);
</script>

<Icon
	class={cn(className, tint && 'reaction-color')}
	style={tint ? `${tint};color:var(--reaction)` : undefined}
	aria-hidden="true"
/>
