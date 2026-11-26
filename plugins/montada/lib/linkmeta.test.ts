// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	DESCRIPTION_MAX,
	TITLE_MAX,
	attributes,
	charsetOf,
	decodeEntities,
	decodePage,
	pageMeta,
	pictureType,
	plainText
} from './linkmeta.mjs';

const page = (head: string, body = '') =>
	`<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe('pageMeta', () => {
	it('reads Open Graph first', () => {
		const m = pageMeta(
			page(`
				<title>Plain title</title>
				<meta name="description" content="Plain description">
				<meta property="og:title" content="OG title">
				<meta property="og:description" content="OG description">
				<meta property="og:site_name" content="Example News">
				<meta property="og:image" content="/img/cover.png">
				<meta name="twitter:title" content="Twitter title">`),
			'https://www.example.com/a/b'
		);
		expect(m).toEqual({
			title: 'OG title',
			description: 'OG description',
			site: 'Example News',
			image: 'https://www.example.com/img/cover.png'
		});
	});

	it('falls back to Twitter, then the description meta and <title>, then the host', () => {
		expect(
			pageMeta(
				page(
					`<title>T</title><meta name="twitter:title" content="TW"><meta name="twitter:image:src" content="https://cdn.example/p.jpg">`
				),
				'https://www.example.com/'
			)
		).toEqual({
			title: 'TW',
			description: '',
			site: 'example.com',
			image: 'https://cdn.example/p.jpg'
		});
		expect(
			pageMeta(
				page(`<title> Just  a\n title </title><meta name=description content=Short>`),
				'http://blog.test/x'
			)
		).toEqual({ title: 'Just a title', description: 'Short', site: 'blog.test', image: null });
	});

	it('takes attributes in any order and quoting, keys in any case', () => {
		const m = pageMeta(
			page(
				`<META CONTENT='Single quoted' PROPERTY='og:title'><meta content=Bare property=og:description>`
			),
			'https://x.test/'
		);
		expect(m.title).toBe('Single quoted');
		expect(m.description).toBe('Bare');
	});

	it('takes the first non-empty value of each', () => {
		const m = pageMeta(
			page(
				`<meta property="og:title" content=""><meta property="og:title" content="Second"><meta property="og:title" content="Third">`
			),
			'https://x.test/'
		);
		expect(m.title).toBe('Second');
	});

	it('ignores meta tags and titles inside scripts, styles, comments, templates and SVG', () => {
		const m = pageMeta(
			page(
				`<!-- <meta property="og:title" content="Commented"> -->
				<script>document.write('<meta property="og:title" content="Scripted">')</script>
				<style>/* <title>Styled</title> */</style>
				<template><meta property="og:description" content="Template"></template>`,
				`<svg><title>Icon</title></svg><title>Real</title>`
			),
			'https://x.test/'
		);
		expect(m).toMatchObject({ title: 'Real', description: '' });
	});

	it('returns plain text: entities decoded, tags dropped, controls and bidi overrides out', () => {
		const m = pageMeta(
			page(
				`<meta property="og:title" content="Tom &amp; Jerry &#8212; &quot;Live&quot; &#x1F600; &unknown;">` +
					`<meta property="og:description" content="<b>Bold</b>&lt;script&gt;alert(1)&lt;/script&gt;\u202eevil\u0007">`
			),
			'https://x.test/'
		);
		expect(m.title).toBe('Tom & Jerry — "Live" 😀 &unknown;');
		// what was a tag in the attribute is dropped; an escaped one stays text, never markup
		expect(m.description).toBe('Bold <script>alert(1)</script>evil');
	});

	it('cuts the title at 200 and the description at 300 characters', () => {
		const m = pageMeta(
			page(
				`<meta property="og:title" content="${'a'.repeat(500)}"><meta property="og:description" content="${'ب'.repeat(500)}">`
			),
			'https://x.test/'
		);
		expect([...m.title]).toHaveLength(TITLE_MAX);
		expect(m.title.endsWith('…')).toBe(true);
		expect([...m.description]).toHaveLength(DESCRIPTION_MAX);
	});

	it('keeps only http(s) pictures, resolved against the page', () => {
		const img = (v: string) =>
			pageMeta(
				page(`<meta property="og:title" content="t"><meta property="og:image" content="${v}">`),
				'https://x.test/dir/page'
			).image;
		expect(img('pic.webp')).toBe('https://x.test/dir/pic.webp');
		expect(img('//cdn.test/p.png')).toBe('https://cdn.test/p.png');
		expect(img('https://x.test/a.png?w=1&amp;h=2')).toBe('https://x.test/a.png?w=1&h=2');
		expect(img('javascript:alert(1)')).toBeNull();
		expect(img('data:image/png;base64,AAAA')).toBeNull();
		expect(img('file:///etc/passwd')).toBeNull();
	});

	it('prefers og:image:secure_url', () => {
		const m = pageMeta(
			page(
				`<meta property="og:title" content="t"><meta property="og:image" content="http://x.test/a.png"><meta property="og:image:secure_url" content="https://x.test/a.png">`
			),
			'https://x.test/'
		);
		expect(m.image).toBe('https://x.test/a.png');
	});

	it('reads Arabic titles', () => {
		const m = pageMeta(
			page(`<meta property="og:title" content="منتدى الأدب العربي">`),
			'https://x.test/'
		);
		expect(m.title).toBe('منتدى الأدب العربي');
	});
});

describe('decodePage / charsetOf', () => {
	it('uses the header, then a meta charset, then UTF-8', () => {
		const ascii = Buffer.from('<meta charset="windows-1256"><title>x</title>');
		expect(charsetOf(ascii, 'ISO-8859-1')).toBe('iso-8859-1');
		expect(charsetOf(ascii, null)).toBe('windows-1256');
		expect(
			charsetOf(
				Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=koi8-r">'),
				null
			)
		).toBe('koi8-r');
		expect(charsetOf(Buffer.from('<title>x</title>'), null)).toBe('utf-8');
		expect(charsetOf(Buffer.from([0xef, 0xbb, 0xbf, 0x41]), 'windows-1256')).toBe('utf-8');
	});

	it('reads a windows-1256 Arabic page', () => {
		// "سلام" in windows-1256
		const bytes = Buffer.concat([
			Buffer.from('<meta charset="windows-1256"><title>'),
			Buffer.from([0xd3, 0xe1, 0xc7, 0xe3]),
			Buffer.from('</title>')
		]);
		expect(pageMeta(decodePage(bytes, null), 'https://x.test/').title).toBe('سلام');
	});

	it('reads an unknown charset as UTF-8', () => {
		expect(decodePage(Buffer.from('<title>نص</title>'), 'x-no-such-charset')).toBe(
			'<title>نص</title>'
		);
	});
});

describe('pictureType', () => {
	const pad = (b: number[]) => Uint8Array.from([...b, ...Array(16).fill(0)]);
	it('knows PNG, JPEG, GIF and WebP by their bytes', () => {
		expect(pictureType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
		expect(pictureType(pad([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
		expect(pictureType(pad([...Buffer.from('GIF89a')]))).toBe('image/gif');
		expect(pictureType(pad([...Buffer.from('GIF87a')]))).toBe('image/gif');
		expect(pictureType(pad([...Buffer.from('RIFF'), 1, 2, 3, 4, ...Buffer.from('WEBP')]))).toBe(
			'image/webp'
		);
	});

	it('refuses SVG, HTML and anything else, whatever it was called', () => {
		for (const s of [
			'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
			'<!doctype html><html><script>alert(1)</script>',
			'<?xml version="1.0"?><x/>',
			'RIFF\x00\x00\x00\x00WAVEfmt ',
			'BM\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00'
		])
			expect(pictureType(Buffer.from(s)), s).toBeNull();
		expect(pictureType(new Uint8Array(3))).toBeNull();
	});
});

describe('plainText / decodeEntities / attributes', () => {
	it('folds whitespace and refuses non-strings', () => {
		expect(plainText('  a \n\t b  ', 10)).toBe('a b');
		expect(plainText(42, 10)).toBe('');
		expect(plainText('abcdef', 4)).toBe('abc…');
	});
	it('decodes numeric references safely', () => {
		expect(decodeEntities('&#0;&#xD800;&#x110000;&#65;')).toBe('���A');
	});
	it('reads attributes', () => {
		expect(attributes(' a="1" B=\'2\' c=3 d ')).toEqual({ a: '1', b: '2', c: '3', d: '' });
	});
});
