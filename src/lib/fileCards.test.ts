import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ signedIn: false }));
vi.mock('$lib/dmart/client', () => ({ hasToken: () => h.signedIn }));

import { loadConfig } from './config';
import { placeholderData } from './fileCards';
import { fileToken } from './model/files';
import { excerpt, renderMarkdown } from './markdown';

const DM = 'http://dm.test:8383';
const at = { subpath: '/c/pub/general', shortname: 't1' };
const file = (scope: string, name: string) =>
	`${DM}/${scope}/payload/media/s/c/pub/general/t1/${name}`;

function cards(md: string): HTMLElement[] {
	const box = document.createElement('div');
	box.innerHTML = renderMarkdown(md, at);
	return Array.from(box.querySelectorAll<HTMLElement>('[data-file-card]'));
}

beforeAll(async () => {
	await loadConfig((async () => ({
		ok: true,
		json: async () => ({ dmartUrl: DM, space: 's' })
	})) as unknown as typeof fetch);
});
beforeEach(() => {
	h.signedIn = false;
});

describe('file cards in a post', () => {
	it('makes a placeholder for a marked link to one of the forum’s files, in the viewer’s scope', () => {
		const [el] = cards(`See [Report Q3.pdf](${file('managed', 'ab12cd.pdf')}#file=12345)`);
		expect(placeholderData(el)).toEqual({
			url: file('public', 'ab12cd.pdf'),
			ext: 'pdf',
			size: 12345,
			voice: false,
			name: 'Report Q3.pdf'
		});
		// where no card is mounted, a download link
		const a = el.querySelector('a');
		expect(a?.getAttribute('href')).toBe(`${file('public', 'ab12cd.pdf')}?download=1`);
		expect(a?.textContent).toBe('Report Q3.pdf');
		expect(el.hasAttribute('data-no-translate')).toBe(true);
		h.signedIn = true;
		expect(placeholderData(cards(`[r](${file('public', 'ab12cd.pdf')}#file=1)`)[0])?.url).toBe(
			file('managed', 'ab12cd.pdf')
		);
	});

	it('marks a voice note (an audio file only), and links an audio file to itself', () => {
		const [voice] = cards(`[Voice note](${file('public', 'v1.webm')}#voice=900)`);
		expect(placeholderData(voice)).toMatchObject({ ext: 'webm', voice: true, size: 900 });
		expect(voice.querySelector('a')?.getAttribute('href')).toBe(file('public', 'v1.webm'));
		const [notVoice] = cards(`[x](${file('public', 'd1.pdf')}#voice=900)`);
		expect(placeholderData(notVoice)?.voice).toBe(false);
	});

	it('follows its post after a move (the URL is the post’s own attachment)', () => {
		const old = `${DM}/public/payload/media/s/c/pub/old/t1/ab.zip`;
		const box = document.createElement('div');
		box.innerHTML = renderMarkdown(`[a.zip](${old}#file=5)`, at);
		expect(placeholderData(box.querySelector('[data-file-card]')!)?.url).toBe(
			file('public', 'ab.zip')
		);
	});

	it('leaves other links alone: unmarked, elsewhere, another space, not a file, with a query', () => {
		const md = [
			`[plain](${file('public', 'ab.pdf')})`,
			`[elsewhere](https://evil.test/managed/payload/media/s/c/pub/general/t1/ab.pdf#file=1)`,
			`[space](${DM}/public/payload/media/other/c/pub/general/t1/ab.pdf#file=1)`,
			`[page](${file('public', 'ab.html')}#file=1)`,
			`[svg](${file('public', 'ab.svg')}#file=1)`,
			`[pic](${file('public', 'ab.png')}#file=1)`,
			`[q](${file('public', 'ab.pdf')}?x=1#file=1)`,
			`[comment](${DM}/public/payload/comment/s/c/pub/general/t1/ab.pdf#file=1)`
		].join('\n\n');
		expect(cards(md)).toEqual([]);
	});

	it('never takes an author’s own placeholder markup', () => {
		const out = renderMarkdown(
			'<span data-file-card="https://evil.test/x.pdf" data-file-ext="pdf" data-file-size="1" data-file-name="x">x</span>',
			at
		);
		expect(out).not.toContain('data-file-card');
		expect(out).not.toContain('evil.test');
	});

	it('drops the line break between files listed one per line', () => {
		const box = document.createElement('div');
		box.innerHTML = renderMarkdown(
			`Files:\n[a.pdf](${file('public', 'a1.pdf')}#file=1)\n[b.zip](${file('public', 'b1.zip')}#file=2)\nafter`,
			at
		);
		const p = box.querySelector('p')!;
		expect(p.querySelectorAll('[data-file-card]')).toHaveLength(2);
		// the break after "Files:" stays; those after each card go
		expect(p.querySelectorAll('br')).toHaveLength(1);
		expect(p.textContent).toContain('after');
	});

	it('shows a name with Markdown characters as it is', () => {
		const [el] = cards(
			`${fileToken('Report_Q3 [final] *v2* $5 (2).pdf', file('public', 'n1.pdf'), 3)}`
		);
		expect(placeholderData(el)?.name).toBe('Report_Q3 [final] *v2* $5 (2).pdf');
	});

	it('reads as the file’s name in an excerpt', () => {
		expect(excerpt(`Notes: [Agenda.docx](${file('public', 'a1.docx')}#file=10)`)).toBe(
			'Notes: Agenda.docx'
		);
	});
});

describe('file cards with dmart under the forum’s own origin', () => {
	beforeAll(async () => {
		await loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl: '/api', space: 's' })
		})) as unknown as typeof fetch);
	});
	afterAll(async () => {
		await loadConfig((async () => ({
			ok: true,
			json: async () => ({ dmartUrl: DM, space: 's' })
		})) as unknown as typeof fetch);
	});

	it('makes a card for a relative payload URL, and none for another path', () => {
		h.signedIn = true;
		const [el] = cards('[a.pdf](/api/public/payload/media/s/c/pub/general/t1/a1.pdf#file=1)');
		expect(placeholderData(el)?.url).toBe('/api/managed/payload/media/s/c/pub/general/t1/a1.pdf');
		expect(
			cards('[a.pdf](/elsewhere/managed/payload/media/s/c/pub/general/t1/a1.pdf#file=1)')
		).toEqual([]);
	});
});
