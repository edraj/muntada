import { mount, unmount } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import { placeholderData } from '$lib/fileCards';
import FileCard from './FileCard.svelte';

/**
 * Mounts a FileCard in each file placeholder of a rendered post (fileCards.ts), as an attachment
 * on the element holding it (`{@attach fileCardsIn(html)}`): runs once its HTML is in and again
 * whenever `html` changes (another rendering swapped in: the nodes are new), unmounting the
 * cards it made before. Does nothing for HTML without a file.
 */
export function fileCardsIn(html: string): Attachment<HTMLElement> {
	return (node) => {
		if (!html.includes('data-file-card')) return;
		const cards: ReturnType<typeof mount>[] = [];
		for (const el of Array.from(node.querySelectorAll('[data-file-card]'))) {
			const data = placeholderData(el);
			if (!data) continue;
			el.replaceChildren();
			cards.push(mount(FileCard, { target: el, props: data }));
		}
		return () => {
			for (const c of cards) void unmount(c);
		};
	};
}
