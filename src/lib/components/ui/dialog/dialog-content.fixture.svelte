<!-- A dialog, open, for dialog-content.test.ts. -->
<script lang="ts">
	import * as Dialog from './index.js';

	let { showCloseButton = true }: { showCloseButton?: boolean } = $props();
</script>

<Dialog.Root open={true}>
	<Dialog.Content {showCloseButton}>
		<Dialog.Header>
			<Dialog.Title>عنوان طويل</Dialog.Title>
		</Dialog.Header>
	</Dialog.Content>
</Dialog.Root>
