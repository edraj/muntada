import { describe, expect, it } from 'vitest';
import {
	PREVIEW_TITLE_MAX,
	PREVIEWS_MAX,
	previewHost,
	previewLinks,
	previewRouteRunning,
	previewText,
	shownPreviews,
	storedPreview,
	toPreviews,
	type LinkPreview
} from './previews';
import { previewsSchema } from './schemas';

describe('previewLinks', () => {
	it('takes links alone on their line, bare or in angle brackets, in order, each once', () => {
		const md = [
			'Have a look:',
			'https://example.com/a?b=1',
			'',
			'  <https://news.test/story>  ',
			'https://example.com/a?b=1',
			'http://plain.test/'
		].join('\n');
		expect(previewLinks(md)).toEqual([
			'https://example.com/a?b=1',
			'https://news.test/story',
			'http://plain.test/'
		]);
	});

	it(`stops at ${PREVIEWS_MAX}`, () => {
		const md = [1, 2, 3, 4, 5].map((n) => `https://x${n}.test/`).join('\n');
		expect(previewLinks(md)).toEqual(['https://x1.test/', 'https://x2.test/', 'https://x3.test/']);
	});

	it('leaves out links in a sentence, a quote, a list, code, and video links', () => {
		const md = [
			'See https://in-a-sentence.test/ here',
			'> https://quoted.test/',
			'- https://listed.test/',
			'1. https://numbered.test/',
			'    https://indented-code.test/',
			'```',
			'https://fenced.test/',
			'```',
			'~~~md',
			'https://tilde-fenced.test/',
			'~~~',
			'[words](https://named-link.test/)',
			'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			'https://vimeo.com/76979871',
			'ftp://files.test/x',
			'https://user:pw@secret.test/',
			'https://after-the-fences.test/'
		].join('\n');
		expect(previewLinks(md)).toEqual(['https://after-the-fences.test/']);
	});

	it('leaves trailing punctuation as GFM does (no link alone then), keeps balanced parentheses', () => {
		expect(previewLinks('https://x.test/end.')).toEqual([]);
		expect(previewLinks('https://x.test/a,')).toEqual([]);
		expect(previewLinks('https://en.wikipedia.org/wiki/Foo_(bar)')).toEqual([
			'https://en.wikipedia.org/wiki/Foo_(bar)'
		]);
		expect(previewLinks('<https://x.test/a>b')).toEqual([]);
	});

	it('reads Windows line ends and nothing', () => {
		expect(previewLinks('a\r\nhttps://x.test/\r\nb')).toEqual(['https://x.test/']);
		expect(previewLinks('')).toEqual([]);
		expect(previewLinks(undefined as unknown as string)).toEqual([]);
	});
});

describe('toPreviews', () => {
	it('keeps well-formed previews, as text, at most 3', () => {
		const raw = [
			{ url: 'https://a.test/', site: 'A', title: 'Title A', description: 'D', image: 'ab12.png' },
			{ url: 'https://b.test/', title: 'Only a title' },
			{ url: 'https://c.test/', description: 'Only words' },
			{ url: 'https://d.test/', title: 'Fourth' }
		];
		expect(toPreviews(raw)).toEqual([
			{ url: 'https://a.test/', site: 'A', title: 'Title A', description: 'D', image: 'ab12.png' },
			{ url: 'https://b.test/', site: '', title: 'Only a title', description: '', image: null },
			{ url: 'https://c.test/', site: '', title: '', description: 'Only words', image: null }
		]);
	});

	it('drops what a hand-written entry could abuse', () => {
		const raw = [
			{ url: 'javascript:alert(1)', title: 'x' },
			{ url: 'https://a.test/', title: '' }, // says nothing
			{ url: 'https://b.test/', title: 'ok', image: 'https://evil.test/p.png' },
			{ url: 'https://c.test/', title: 'ok', image: '../../x.png' },
			{ url: 'https://d.test/', title: 'ok', image: 'ab.svg' },
			{ url: 'https://b.test/', title: 'again' },
			'nonsense',
			null
		];
		const out = toPreviews(raw);
		expect(out.map((p) => p.url)).toEqual([
			'https://b.test/',
			'https://c.test/',
			'https://d.test/'
		]);
		expect(out.every((p) => p.image === null)).toBe(true);
		expect(toPreviews('not a list')).toEqual([]);
	});

	it('takes control and direction-override characters out, and cuts long text', () => {
		const [p] = toPreviews([
			{
				url: 'https://a.test/',
				title: 'safe\u202eesrever\u2066 x\u0000',
				description: 'y'.repeat(900)
			}
		]);
		expect(p.title).toBe('safe esrever x');
		expect([...p.description]).toHaveLength(300);
		expect(previewText('a'.repeat(500), PREVIEW_TITLE_MAX)).toHaveLength(PREVIEW_TITLE_MAX);
	});
});

describe('shownPreviews', () => {
	const stored: LinkPreview[] = [
		{ url: 'https://a.test/', site: '', title: 'A', description: '', image: null },
		{ url: 'https://b.test/', site: '', title: 'B', description: '', image: null }
	];
	it('shows a stored preview only while its link stands alone on a line, in the text order', () => {
		expect(shownPreviews('https://b.test/\n\nhttps://a.test/', stored).map((p) => p.title)).toEqual(
			['B', 'A']
		);
		// edited into a sentence, or removed: no card
		expect(
			shownPreviews('see https://a.test/ and\nhttps://b.test/', stored).map((p) => p.title)
		).toEqual(['B']);
		expect(shownPreviews('nothing', stored)).toEqual([]);
		expect(shownPreviews('https://a.test/', [])).toEqual([]);
	});
});

describe('storedPreview / previewsSchema', () => {
	it('leaves empty texts out (dmart drops them) and fits the schema', () => {
		const p = storedPreview({
			url: 'https://a.test/',
			site: '',
			title: 'T',
			description: '',
			image: null
		});
		expect(p).toEqual({ url: 'https://a.test/', title: 'T', image: null });
		const keys = Object.keys(previewsSchema.items.properties);
		for (const k of Object.keys(p)) expect(keys).toContain(k);
		expect(previewsSchema.maxItems).toBe(PREVIEWS_MAX);
		expect(previewsSchema.items.additionalProperties).toBe(false);
		expect(new RegExp(previewsSchema.items.properties.image.pattern).test('ab12_-x.webp')).toBe(
			true
		);
		expect(new RegExp(previewsSchema.items.properties.image.pattern).test('a/b.png')).toBe(false);
	});
});

describe('previewRouteRunning', () => {
	const status = (version: string | null, active = true, space = 'montada') => ({
		space,
		plugins: { montada_api: { active, version } }
	});
	it('needs montada_api 1.2.0 or later, on, for this forum', () => {
		expect(previewRouteRunning(status('1.2.0'), 'montada')).toBe(true);
		expect(previewRouteRunning(status('1.10.0'), 'montada')).toBe(true);
		expect(previewRouteRunning(status('2.0.0'), 'montada')).toBe(true);
		expect(previewRouteRunning(status('1.1.9'), 'montada')).toBe(false);
		expect(previewRouteRunning(status('1.2.0', false), 'montada')).toBe(false);
		expect(previewRouteRunning(status('1.2.0', true, 'other'), 'montada')).toBe(false);
		expect(previewRouteRunning(status(null), 'montada')).toBe(false);
		expect(previewRouteRunning(null, 'montada')).toBe(false);
		expect(previewRouteRunning({ space: 'montada', plugins: {} }, 'montada')).toBe(false);
	});
});

describe('previewHost', () => {
	it("is the link's host without www", () => {
		expect(previewHost('https://www.example.com/a')).toBe('example.com');
		expect(previewHost('nonsense')).toBe('');
	});
});
