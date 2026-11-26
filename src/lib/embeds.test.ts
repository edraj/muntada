import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import {
	bareVideoLink,
	embedSrc,
	installVideoEmbeds,
	parseStart,
	parseVideoUrl,
	playVideo,
	VIDEO_PLAY_LABEL_ID,
	VIDEO_TITLE_LABEL_ID
} from './embeds';
import { renderMarkdown } from './markdown';

const ID = 'dQw4w9WgXcQ';

describe('parseStart', () => {
	it('reads seconds, 1m30s and 1h2m3s; nothing else', () => {
		expect(parseStart('90')).toBe(90);
		expect(parseStart('90s')).toBe(90);
		expect(parseStart('1m30s')).toBe(90);
		expect(parseStart('1h2m3s')).toBe(3723);
		expect(parseStart('2m')).toBe(120);
		for (const v of ['', null, undefined, '0', 'abc', '1x', '-5', '999999', 'h'])
			expect(parseStart(v)).toBeNull();
	});
});

describe('parseVideoUrl', () => {
	it('knows every YouTube link shape, with its start', () => {
		const yt = (start: number | null = null) => ({
			provider: 'youtube',
			id: ID,
			start,
			hash: null
		});
		expect(parseVideoUrl(`https://www.youtube.com/watch?v=${ID}`)).toEqual(yt());
		expect(parseVideoUrl(`https://youtube.com/watch?v=${ID}&t=1m5s`)).toEqual(yt(65));
		expect(parseVideoUrl(`http://m.youtube.com/watch?feature=x&v=${ID}`)).toEqual(yt());
		expect(parseVideoUrl(`https://youtu.be/${ID}?t=42`)).toEqual(yt(42));
		expect(parseVideoUrl(`https://youtu.be/${ID}?si=abc`)).toEqual(yt());
		expect(parseVideoUrl(`https://www.youtube.com/shorts/${ID}`)).toEqual(yt());
		expect(parseVideoUrl(`https://www.youtube.com/embed/${ID}?start=30`)).toEqual(yt(30));
		expect(parseVideoUrl(`https://www.youtube.com/live/${ID}?t=10`)).toEqual(yt(10));
		expect(parseVideoUrl(`https://www.youtube-nocookie.com/embed/${ID}`)).toEqual(yt());
	});

	it('knows Vimeo links: plain, unlisted, a channel’s and the player’s', () => {
		expect(parseVideoUrl('https://vimeo.com/76979871')).toEqual({
			provider: 'vimeo',
			id: '76979871',
			start: null,
			hash: null
		});
		expect(parseVideoUrl('https://vimeo.com/76979871/a1b2c3d4e5#t=90s')).toMatchObject({
			id: '76979871',
			hash: 'a1b2c3d4e5',
			start: 90
		});
		expect(parseVideoUrl('https://vimeo.com/channels/staffpicks/123456')).toMatchObject({
			id: '123456'
		});
		expect(parseVideoUrl('https://player.vimeo.com/video/123?h=abcdef12')).toMatchObject({
			id: '123',
			hash: 'abcdef12'
		});
	});

	it('refuses anything else', () => {
		for (const url of [
			'',
			'not a url',
			`javascript:alert('https://youtu.be/${ID}')`,
			`https://evil.example/watch?v=${ID}`,
			`https://youtube.com.evil.example/watch?v=${ID}`,
			`https://www.youtube.com/watch?v=short`,
			`https://www.youtube.com/watch?v=${ID}"onload=x`,
			`https://www.youtube.com/playlist?list=PL123`,
			`https://www.youtube.com/channel/${ID}`,
			`https://youtu.be/${ID}/extra`,
			`https://user:pw@youtu.be/${ID}`,
			`https://youtu.be:8443/${ID}`,
			`ftp://youtu.be/${ID}`,
			'https://vimeo.com/abc',
			'https://vimeo.com/123/<script>',
			'https://player.vimeo.com/video/12a'
		])
			expect(parseVideoUrl(url), url).toBeNull();
	});
});

describe('embedSrc', () => {
	it('plays YouTube from youtube-nocookie and Vimeo with Do Not Track, from the id alone', () => {
		expect(embedSrc({ provider: 'youtube', id: ID, start: 65, hash: null })).toBe(
			`https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&rel=0&start=65`
		);
		expect(embedSrc({ provider: 'vimeo', id: '42', start: null, hash: 'abcdef' })).toBe(
			'https://player.vimeo.com/video/42?dnt=1&autoplay=1&h=abcdef'
		);
		expect(embedSrc({ provider: 'vimeo', id: '42', start: 9, hash: null })).toBe(
			'https://player.vimeo.com/video/42?dnt=1&autoplay=1#t=9s'
		);
	});
});

describe('bareVideoLink', () => {
	const a = (href: string, text: string) => {
		const el = document.createElement('a');
		el.setAttribute('href', href);
		el.textContent = text;
		return el;
	};
	it('takes a link whose text is its own address', () => {
		expect(bareVideoLink(a(`https://youtu.be/${ID}`, `https://youtu.be/${ID}`))?.id).toBe(ID);
		expect(
			bareVideoLink(a(`http://www.youtube.com/watch?v=${ID}`, `www.youtube.com/watch?v=${ID}`))?.id
		).toBe(ID);
	});
	it('leaves a link with words of the author’s, or text naming another video', () => {
		expect(bareVideoLink(a(`https://youtu.be/${ID}`, 'my video'))).toBeNull();
		expect(bareVideoLink(a(`https://youtu.be/${ID}`, 'https://youtu.be/aaaaaaaaaaa'))).toBeNull();
		expect(bareVideoLink(a('https://example.com', 'https://example.com'))).toBeNull();
	});
});

/** The rendered HTML in a fresh body, as `{@html}` puts it on the page. */
function mount(md: string): HTMLElement {
	document.body.innerHTML = `<span id="${VIDEO_PLAY_LABEL_ID}" hidden>Play video</span><span id="${VIDEO_TITLE_LABEL_ID}" hidden>video player</span><div id="post"></div>`;
	const post = document.getElementById('post')!;
	post.innerHTML = renderMarkdown(md);
	return post;
}

describe('video cards in posts', () => {
	let cleanup: (() => void) | null = null;
	beforeEach(() => {
		cleanup = installVideoEmbeds(document);
	});
	afterEach(() => {
		cleanup?.();
		document.body.innerHTML = '';
	});

	it('makes a bare link alone in its paragraph a card: name, link, Play, and nothing loaded', () => {
		const post = mount(`Look:\n\nhttps://www.youtube.com/watch?v=${ID}&t=30\n\nNice, right?`);
		const card = post.querySelector('[data-video-embed]')!;
		expect(card.getAttribute('data-video-embed')).toBe('youtube');
		expect(card.querySelector('[data-video-provider]')!.textContent).toBe('YouTube');
		const play = card.querySelector('button[data-video-play]')!;
		expect(play.getAttribute('type')).toBe('button');
		expect(play.getAttribute('aria-labelledby')).toBe(VIDEO_PLAY_LABEL_ID);
		const link = card.querySelector(':scope > a')!;
		expect(link.getAttribute('href')).toBe(`https://www.youtube.com/watch?v=${ID}&t=30`);
		expect(link.getAttribute('rel')).toBe('nofollow noopener noreferrer');
		expect(post.querySelectorAll('iframe, img, video')).toHaveLength(0);
		expect(post.querySelectorAll('p')).toHaveLength(2);
	});

	it('makes a link alone on its line a card, splitting the paragraph around it', () => {
		const post = mount(`Before\nhttps://vimeo.com/76979871\nafter`);
		const kids = Array.from(post.children).map(
			(e) => e.tagName + (e.getAttribute('data-video-embed') ?? '')
		);
		expect(kids).toEqual(['P', 'DIVvimeo', 'P']);
		expect(post.children[0].textContent?.trim()).toBe('Before');
		expect(post.children[2].textContent?.trim()).toBe('after');
	});

	it('leaves a link inside a sentence, a named link, a quote and a list as links', () => {
		for (const md of [
			`Watch https://youtu.be/${ID} now`,
			`[my video](https://youtu.be/${ID})`,
			`> https://youtu.be/${ID}`,
			`- https://youtu.be/${ID}`,
			`https://youtu.be/${ID} and https://youtu.be/${ID}`
		]) {
			const post = mount(md);
			expect(post.querySelector('[data-video-embed]'), md).toBeNull();
			expect(post.querySelector('a[href]'), md).not.toBeNull();
		}
	});

	it('plays on click: a nocookie player with a tight allow list, a sandbox and a referrer policy', () => {
		const post = mount(`https://youtu.be/${ID}?t=1m`);
		(post.querySelector('button[data-video-play]') as HTMLButtonElement).click();
		const f = post.querySelector('iframe')!;
		expect(f.getAttribute('src')).toBe(
			`https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&rel=0&start=60`
		);
		expect(f.getAttribute('allow')).toBe(
			'autoplay; encrypted-media; fullscreen; picture-in-picture'
		);
		expect(f.getAttribute('sandbox')).toContain('allow-scripts');
		expect(f.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
		expect(f.getAttribute('title')).toBe('YouTube: video player');
		expect(post.querySelector('button[data-video-play]')).toBeNull();
		expect(document.activeElement).toBe(f);
	});

	it('plays the video the link names, parsed again: a link changed on the page plays nothing', () => {
		const post = mount(`https://youtu.be/${ID}`);
		post.querySelector('[data-video-embed] > a')!.setAttribute('href', 'https://evil.example/x');
		(post.querySelector('button[data-video-play]') as HTMLButtonElement).click();
		expect(post.querySelector('iframe')).toBeNull();
	});
});

describe('an author’s own HTML embeds nothing', () => {
	afterEach(() => {
		document.body.innerHTML = '';
	});

	it('still strips every iframe, a YouTube one included', () => {
		for (const md of [
			`<iframe src="https://www.youtube-nocookie.com/embed/${ID}"></iframe>`,
			`<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
			`<object data="https://youtu.be/${ID}"></object><embed src="https://youtu.be/${ID}">`
		]) {
			expect(renderMarkdown(md)).not.toMatch(/<(iframe|object|embed)/);
		}
	});

	it('cannot pose as a card: the markers and the button are stripped, and a click plays nothing', () => {
		const cleanup = installVideoEmbeds(document);
		const fake = `<div data-video-embed="youtube"><div data-video-frame=""><span data-video-provider="">YouTube</span><button type="button" data-video-play="">Play</button></div><a href="https://youtu.be/${ID}">x</a></div>`;
		const html = renderMarkdown(fake);
		expect(html).not.toMatch(/data-video-|<button/);
		const post = mount(fake);
		for (const el of Array.from(post.querySelectorAll('*'))) (el as HTMLElement).click();
		expect(post.querySelector('iframe')).toBeNull();
		cleanup();
	});

	it('playVideo ignores a Play button outside a card', () => {
		const b = document.createElement('button');
		b.setAttribute('data-video-play', '');
		document.body.append(b);
		expect(playVideo(b)).toBeNull();
	});
});
