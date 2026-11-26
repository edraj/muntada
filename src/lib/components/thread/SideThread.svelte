<!--
  A main reply's side conversation, wired to the thread page's model as every layout's thread view
  draws it: the closed line (SideLine: who replied, "N new") that opens and hides it, then the
  conversation (SideConversation) once opened this visit. Hide replies only hides the region: it
  stays mounted, so a draft in its box survives.
  Props: model, thread, host (the main reply), line (its line, null without side replies), side
  (its conversation, undefined until opened), lineClass? / sideClass? (the line's and the
  region's wrappers).
-->
<script lang="ts">
	import type { LineSummary } from '$lib/forum/conversations';
	import type { Opened, ThreadViewModel } from '$lib/layouts/threadModel';
	import type { Reply, Thread } from '$lib/model/types';
	import SideConversation from './SideConversation.svelte';
	import SideLine from './SideLine.svelte';

	interface Props {
		model: ThreadViewModel;
		thread: Thread;
		host: Reply;
		line: LineSummary | null;
		side: Opened | undefined;
		lineClass?: string;
		sideClass?: string;
	}

	let { model: m, thread: t, host: r, line, side, lineClass, sideClass }: Props = $props();

	const NO_NAMES: readonly string[] = [];
</script>

{#if line}
	<div class={lineClass}>
		<SideLine
			summary={line}
			open={!!side?.shown}
			controls={m.regionId(r.shortname)}
			onclick={() => m.toggle(r.shortname)}
			onseen={m.member ? () => m.passLine(t, r.shortname) : undefined}
			settling={m.settling}
		/>
	</div>
{/if}
{#if side}
	<!-- Hide replies hides the region; it stays mounted (a draft survives) -->
	<div hidden={!side.shown} class={sideClass}>
		<SideConversation
			thread={t}
			host={r}
			names={m.sideNames.get(r.shortname) ?? NO_NAMES}
			id={m.regionId(r.shortname)}
			target={side.target}
			canWrite={m.canWrite}
			bind:prefill={() => m.prefill(r.shortname).get(), (v) => m.prefill(r.shortname).set(v)}
			quotedAuthor={m.authorOf}
			onquote={m.canWrite ? m.onquote : undefined}
			onreply={m.replyTo}
			onseen={m.member ? (name) => m.pass(t, [name]) : undefined}
			settling={m.settling}
			onarrived={m.arrived}
			onreplies={(rs) => m.noteSide(t, rs)}
			onhide={() => m.hide(r.shortname)}
		/>
	</div>
{/if}
