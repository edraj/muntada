// What Listen reads of a post: the shown body's words block by block (code blocks, formulas,
// diagrams, covered spoilers and pictures without alt text left out; quotes, link text, alt text
// read), then cut into sentence-sized chunks no longer than CHUNK_MAX.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import { renderMarkdown } from '$lib/markdown';
import { revealSpoiler } from '$lib/spoilers';
import { CHUNK_MAX, postBodyOf, siteName, speechChunks, spokenBlocks } from './speechText';

function body(html: string): HTMLElement {
	const el = document.createElement('div');
	el.className = 'md';
	el.innerHTML = html;
	document.body.append(el);
	return el;
}

afterEach(() => {
	document.body.innerHTML = '';
});

describe('spokenBlocks', () => {
	it('reads a rendered post: headings, paragraphs, lists, quotes, links and inline code', () => {
		const md = [
			'## A short guide',
			'',
			'Welcome to **the forum** today.',
			'',
			'- first item',
			'- second item',
			'',
			'> a quoted line',
			'',
			'Read [the full guide](https://example.com/guide) and run `npm test` first.'
		].join('\n');
		expect(spokenBlocks(body(renderMarkdown(md)))).toEqual([
			'A short guide',
			'Welcome to the forum today.',
			'first item',
			'second item',
			'a quoted line',
			'Read the full guide and run npm test first.'
		]);
	});

	it('leaves out code blocks, formulas and diagrams, drawn or not', () => {
		const md = [
			'Before the code.',
			'',
			'```js',
			'const secret = 1;',
			'```',
			'',
			'The area is $a^2$ here.',
			'',
			'$$',
			'x = y',
			'$$',
			'',
			'```mermaid',
			'graph TD; A-->B',
			'```',
			'',
			'```math',
			'e = mc^2',
			'```',
			'',
			'After the diagram.'
		].join('\n');
		const el = body(renderMarkdown(md));
		// as rich/draw.ts leaves a drawn formula and a diagram that failed, with its note
		const formula = el.querySelector('[data-math="inline"]')!;
		formula.insertAdjacentHTML('beforeend', '<span class="katex"><math><mi>a</mi></math></span>');
		const diagram = el.querySelector('[data-diagram]')!;
		diagram.insertAdjacentHTML('beforeend', '<p data-rich-note="">Couldn’t draw this</p>');
		expect(spokenBlocks(el)).toEqual([
			'Before the code.',
			'The area is here.',
			'After the diagram.'
		]);
	});

	it('reads a spoiler only once it is revealed', () => {
		const el = body(renderMarkdown('The ending: ||they win|| and that is all.'));
		expect(spokenBlocks(el)).toEqual(['The ending: and that is all.']);
		revealSpoiler(el.querySelector<HTMLElement>('[data-spoiler]')!);
		expect(spokenBlocks(el)).toEqual(['The ending: they win and that is all.']);
	});

	it('reads a picture’s alt text, never its file or the viewer’s label', () => {
		const el = body(renderMarkdown('Look: ![A red bicycle](/one.png) and ![](/two.png) done.'));
		// as PostBody marks pictures (pictures.ts): a picture without alt text gets a label
		el.querySelectorAll('img')[1].setAttribute('aria-label', 'Picture');
		expect(spokenBlocks(el)).toEqual(['Look: A red bicycle and done.']);
		const only = body(renderMarkdown('![](/three.png)'));
		expect(spokenBlocks(only)).toEqual([]);
	});

	it('reads a link that is only an address as its site, and a mention without its @', () => {
		const el = body(
			renderMarkdown('See https://www.example.com/a/very/long/path?x=1 and thank you @dana_1.')
		);
		expect(el.querySelector('a[data-mention]')).not.toBeNull();
		expect(spokenBlocks(el)).toEqual(['See example.com and thank you dana_1.']);
	});

	it('reads each table cell as a block, and a line break as a pause', () => {
		const md = [
			'| Name | Value |',
			'|---|---|',
			'| one | two |',
			'',
			'first line',
			'second line'
		].join('\n');
		expect(spokenBlocks(body(renderMarkdown(md)))).toEqual([
			'Name',
			'Value',
			'one',
			'two',
			'first line',
			'second line'
		]);
	});

	it('leaves out what is hidden, a closed details but its summary, and video cards', () => {
		const el = body(
			[
				'<p>Shown <span hidden>hidden</span><span aria-hidden="true">decor</span> text.</p>',
				'<details><summary>More</summary><p>Folded away</p></details>',
				'<details open><summary>Open</summary><p>Unfolded</p></details>',
				'<div data-video-embed="youtube"><div data-video-frame=""><span>YouTube</span></div>',
				'<a href="https://youtu.be/x">https://youtu.be/x</a></div>',
				'<p>Arabic: مرحبا بكم</p>'
			].join('')
		);
		expect(spokenBlocks(el)).toEqual([
			'Shown text.',
			'More',
			'Open',
			'Unfolded',
			'Arabic: مرحبا بكم'
		]);
	});

	it('leaves out a file card, its name, type, size and Download, and a voice note', () => {
		const el = body(
			'<p>The report: <span data-file-card="https://d/x.pdf" data-file-ext="pdf">' +
				'<span>Report.pdf</span> <span>PDF document · PDF · 1.2 MB</span> <a href="#">Download</a>' +
				'</span> has the numbers.</p>' +
				'<div data-file-card="https://d/v.webm" data-file-voice=""><audio controls></audio>' +
				'<span>Voice note · 0:42</span></div>'
		);
		expect(spokenBlocks(el)).toEqual(['The report: has the numbers.']);
	});

	it('drops blocks without a letter or a digit', () => {
		expect(spokenBlocks(body('<p>— … —</p><p>🙂</p><p>42</p>'))).toEqual(['42']);
	});
});

describe('siteName', () => {
	it('names the site of an address', () => {
		expect(siteName('https://www.example.com/x')).toBe('example.com');
		expect(siteName('www.example.org')).toBe('example.org');
		expect(siteName('http://sub.example.net:8080/')).toBe('sub.example.net');
		expect(siteName('not a url')).toBeNull();
	});
});

describe('speechChunks', () => {
	it('keeps short blocks whole, and never puts two blocks in one chunk', () => {
		expect(speechChunks(['A heading', 'One. Two.'])).toEqual(['A heading', 'One. Two.']);
	});

	it('packs a long block’s sentences into chunks of at most CHUNK_MAX', () => {
		const sentence = (n: number) => `This is sentence number ${n} of a rather long paragraph.`;
		const block = Array.from({ length: 8 }, (_, i) => sentence(i + 1)).join(' ');
		const chunks = speechChunks([block]);
		expect(chunks.length).toBeGreaterThan(1);
		for (const c of chunks) {
			expect(c.length).toBeLessThanOrEqual(CHUNK_MAX);
			// whole sentences only
			expect(c).toMatch(/^This is sentence number \d+.*paragraph\.$/);
		}
		expect(chunks.join(' ')).toBe(block);
	});

	it('ends Arabic sentences at ؟ and the full stop, and English ones after a closing quote', () => {
		expect(speechChunks(['كيف حالك؟ أنا بخير. شكرا'], 12)).toEqual([
			'كيف حالك؟',
			'أنا بخير.',
			'شكرا'
		]);
		expect(speechChunks(['He said "stop." Then left.'], 16)).toEqual([
			'He said "stop."',
			'Then left.'
		]);
	});

	it('cuts a sentence too long for one chunk at its clauses, then between words', () => {
		const clauses = speechChunks(['first part here, second part here; third part here'], 20);
		expect(clauses).toEqual(['first part here,', 'second part here;', 'third part here']);
		const arabic = speechChunks(['الجزء الأول هنا، الجزء الثاني هنا'], 18);
		expect(arabic).toEqual(['الجزء الأول هنا،', 'الجزء الثاني هنا']);
		const words = speechChunks(['one two three four five six seven eight nine ten'], 15);
		expect(words).toEqual(['one two three', 'four five six', 'seven eight', 'nine ten']);
		for (const c of words) expect(c.length).toBeLessThanOrEqual(15);
	});

	it('cuts a word longer than a chunk, never inside a character', () => {
		const long = 'a'.repeat(25) + '😀';
		const chunks = speechChunks([long], 10);
		expect(chunks).toEqual(['aaaaaaaaaa', 'aaaaaaaaaa', 'aaaaa😀']);
	});

	it('has nothing to say for no blocks', () => {
		expect(speechChunks([])).toEqual([]);
	});
});

describe('postBodyOf', () => {
	it('finds the body of the post a button is in, not one of a post drawn inside it', () => {
		document.body.innerHTML = [
			'<article data-post="a">',
			'<div class="md" data-post-body="" id="a-body"><p>A</p></div>',
			'<article data-post="b"><div class="md" data-post-body="" id="b-body"></div>',
			'<footer><button id="b-listen"></button></footer></article>',
			'<footer><button id="a-listen"></button></footer>',
			'</article>',
			'<button id="loose"></button>'
		].join('');
		expect(postBodyOf(document.getElementById('a-listen')!)?.id).toBe('a-body');
		expect(postBodyOf(document.getElementById('b-listen')!)?.id).toBe('b-body');
		expect(postBodyOf(document.getElementById('loose')!)).toBeNull();
	});
});
