// A post's link previews as readers see them: text only, pictures from the post's own
// attachments, a card only while its link stands alone on a line of the text.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

vi.mock('$lib/dmart/client', () => ({
	payloadUrl: (rt: string, sub: string, sn: string, ext: string) =>
		`https://forum.test/api/public/payload/${rt}/montada/${sub.replace(/^\/+/, '')}/${sn}.${ext}`
}));

import type { Reply } from '$lib/model/types';
import LinkPreviewCards from './LinkPreviewCards.svelte';

const reply = (body: string, previews: unknown) =>
	({
		ref: { subpath: '/c/pub/general/t1', shortname: 'r1' },
		body: { body, previews }
	}) as unknown as Reply;

let comp: ReturnType<typeof mount> | null = null;
function draw(post: Reply): HTMLElement {
	const target = document.createElement('div');
	document.body.append(target);
	comp = mount(LinkPreviewCards, { target, props: { post } });
	flushSync();
	return target;
}
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	document.body.replaceChildren();
});

describe('LinkPreviewCards', () => {
	it('draws a card per link alone on its line, linking out, with its picture from the post', () => {
		const el = draw(
			reply('Look:\nhttps://www.news.test/story\n\nhttps://b.test/', [
				{
					url: 'https://www.news.test/story',
					site: 'The News',
					title: 'A story',
					description: 'What happened',
					image: 'ab12.webp'
				},
				{ url: 'https://b.test/', title: 'B' }
			])
		);
		const cards = el.querySelectorAll('a[data-link-preview]');
		expect(cards).toHaveLength(2);
		const a = cards[0];
		expect(a.getAttribute('href')).toBe('https://www.news.test/story');
		expect(a.getAttribute('target')).toBe('_blank');
		expect(a.getAttribute('rel')).toContain('nofollow');
		expect(a.getAttribute('rel')).toContain('noopener');
		expect(a.textContent).toContain('The News · news.test');
		expect(a.textContent).toContain('A story');
		expect(a.textContent).toContain('What happened');
		expect(a.querySelector('img')?.getAttribute('src')).toBe(
			'https://forum.test/api/public/payload/media/montada/c/pub/general/t1/r1/ab12.webp'
		);
		expect(cards[1].querySelector('img')).toBeNull();
	});

	it('shows stored HTML as text, and never a picture from elsewhere', () => {
		const el = draw(
			reply('https://a.test/', [
				{
					url: 'https://a.test/',
					title: '<img src=x onerror=alert(1)>',
					description: '<script>alert(1)</script>',
					image: 'https://evil.test/track.png'
				}
			])
		);
		const a = el.querySelector('a[data-link-preview]')!;
		expect(a.querySelector('script')).toBeNull();
		expect(el.querySelectorAll('img')).toHaveLength(0);
		expect(a.textContent).toContain('<img src=x onerror=alert(1)>');
		expect(a.textContent).toContain('<script>alert(1)</script>');
	});

	it('draws nothing for a link no longer alone on its line, or a link that is no web address', () => {
		expect(
			draw(
				reply('see https://a.test/ there', [{ url: 'https://a.test/', title: 'A' }])
			).querySelector('[data-testid="link-previews"]')
		).toBeNull();
		unmount(comp!);
		comp = null;
		expect(
			draw(
				reply('javascript:alert(1)', [{ url: 'javascript:alert(1)', title: 'A' }])
			).querySelector('a')
		).toBeNull();
	});
});
