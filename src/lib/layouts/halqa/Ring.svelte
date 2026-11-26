<!--
  Halqa's mark: a ring of people (a circle with three dots on it), drawn in the current colour.
  Decorative: the link around it carries the name. Props: class?.
-->
<script lang="ts">
	let { class: className }: { class?: string } = $props();
</script>

<svg viewBox="0 0 40 40" class={className} aria-hidden="true" focusable="false">
	<circle cx="20" cy="20" r="14" fill="none" stroke="currentColor" stroke-width="3.5" />
	<circle cx="20" cy="6" r="4" fill="currentColor" />
	<circle cx="32" cy="27" r="4" fill="currentColor" />
	<circle cx="8" cy="27" r="4" fill="currentColor" />
</svg>
