<!--
  The emailed one-time code: digits only (Arabic-Indic digits are converted), left-to-right.
  Props: id, value (bindable), disabled?, invalid?.
-->
<script lang="ts">
	import { Input } from '$lib/components/ui/input';

	let {
		id,
		value = $bindable(''),
		disabled = false,
		invalid = false
	}: { id: string; value?: string; disabled?: boolean; invalid?: boolean } = $props();

	const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

	function normalize(v: string): string {
		let out = '';
		for (const ch of v) {
			const i = ARABIC_DIGITS.indexOf(ch);
			if (i >= 0) out += String(i);
			else if (ch >= '0' && ch <= '9') out += ch;
		}
		return out.slice(0, 12);
	}

	function oninput(e: Event & { currentTarget: HTMLInputElement }) {
		const n = normalize(e.currentTarget.value);
		e.currentTarget.value = n;
		value = n;
	}
</script>

<Input
	{id}
	{value}
	{oninput}
	{disabled}
	name="code"
	inputmode="numeric"
	autocomplete="one-time-code"
	dir="ltr"
	required
	aria-invalid={invalid || undefined}
	class="text-center font-mono text-lg tracking-[0.4em]"
/>
