import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));

import { renderMarkdown } from '$lib/markdown';
import { NO_TRANSLATE, translatableTexts, translateHtml } from './translateHtml';

/** A fake translator: brackets the text, and records what it was given. */
function fake() {
	const seen: string[] = [];
	const translate = async (s: string) => {
		seen.push(s);
		return `[${s}]`;
	};
	return { seen, translate };
}

const parse = (html: string) => {
	const tpl = document.createElement('template');
	tpl.innerHTML = html;
	return tpl.content;
};

describe('translateHtml', () => {
	it('translates the text blocks and keeps the markup', async () => {
		const { seen, translate } = fake();
		const html = [
			'<h2>عنوان</h2>',
			'<p>مرحبا <strong>بالعالم</strong> اقرأ <a href="https://example.com/x" rel="nofollow">الدليل</a>.</p>',
			'<ul><li>واحد</li><li>اثنان</li></ul>',
			'<blockquote><p>اقتباس</p></blockquote>',
			'<table><tbody><tr><td>خلية</td></tr></tbody></table>'
		].join('');
		const out = parse(await translateHtml(html, translate));
		expect(out.querySelector('h2')!.textContent).toBe('[عنوان]');
		const p = out.querySelector('p')!;
		expect(p.querySelector('strong')!.textContent).toBe('[بالعالم]');
		const a = p.querySelector('a')!;
		expect(a.getAttribute('href')).toBe('https://example.com/x');
		expect(a.getAttribute('rel')).toBe('nofollow');
		expect(a.textContent).toBe('[الدليل]');
		// the spaces around a run stay; punctuation alone is not sent
		expect(p.textContent).toBe('[مرحبا] [بالعالم] [اقرأ] [الدليل].');
		expect([...out.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
			'[واحد]',
			'[اثنان]'
		]);
		expect(out.querySelector('blockquote p')!.textContent).toBe('[اقتباس]');
		expect(out.querySelector('td')!.textContent).toBe('[خلية]');
		expect(seen).not.toContain('.');
	});

	it('never sends code, no-translate parts, mentions, video cards or bare addresses', async () => {
		const { seen, translate } = fake();
		const html = [
			'<pre><code>const keep = "مرحبا";</code></pre>',
			'<p>شغّل <code>npm run build</code> ثم <kbd>Ctrl</kbd></p>',
			'<div data-no-translate="">$$x^2$$ formula</div>',
			'<span translate="no">Montada</span>',
			'<p><a href="/u/sam" data-mention="sam">@sam</a> <a href="https://example.com">https://example.com</a></p>',
			'<div data-video-embed=""><span>YouTube</span></div>',
			'<p>نص عادي</p>'
		].join('');
		const out = await translateHtml(html, translate);
		expect(seen).toEqual(['شغّل', 'ثم', 'نص عادي']);
		expect(out).toContain('const keep = "مرحبا";');
		expect(out).toContain('<code>npm run build</code>');
		expect(out).toContain('$$x^2$$ formula');
		expect(out).toContain('>@sam</a>');
	});

	it('asks once per distinct run', async () => {
		const { seen, translate } = fake();
		await translateHtml('<p>نعم</p><p>نعم</p><p>لا</p>', translate);
		expect(seen).toEqual(['نعم', 'لا']);
	});

	it("puts the translator's output in as text, never as markup", async () => {
		const out = parse(
			await translateHtml('<p>نص</p>', async () => '<img src=x onerror="alert(1)">&amp;')
		);
		expect(out.querySelector('img')).toBe(null);
		expect(out.querySelector('p')!.textContent).toBe('<img src=x onerror="alert(1)">&amp;');
	});

	it('fails as a whole when a run fails', async () => {
		await expect(
			translateHtml('<p>واحد</p><p>اثنان</p>', async (s) => {
				if (s === 'اثنان') throw new Error('quota');
				return s;
			})
		).rejects.toThrow('quota');
	});

	it("works on the post renderer's output (code blocks, spoilers, mentions)", async () => {
		const { seen, translate } = fake();
		const html = renderMarkdown(
			'مرحبا @sam هذا ||سر||\n\n```js\nconst a = "نص";\n```\n\n- بند **مهم**'
		);
		const out = parse(await translateHtml(html, translate));
		expect(seen).not.toContain('const a = "نص";');
		expect(seen.some((s) => s.includes('@sam'))).toBe(false);
		expect(seen).toContain('سر');
		expect(out.querySelector('span[data-spoiler]')!.textContent).toContain('[سر]');
		expect(out.querySelector('pre')!.textContent).toContain('const a = "نص";');
		expect(out.querySelector('li strong')!.textContent).toBe('[مهم]');
	});
});

describe('translatableTexts', () => {
	it('skips every NO_TRANSLATE element', () => {
		const root = parse('<p>كلمة <code>code</code> <var>x</var> <samp>out</samp></p>');
		expect(translatableTexts(root).map((t) => t.data)).toEqual(['كلمة ']);
		expect(NO_TRANSLATE).toContain('[data-no-translate]');
	});
});
