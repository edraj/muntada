import { describe, expect, it } from 'vitest';
import { ownWords, postLanguage, textLanguage } from './postLanguage';

describe('textLanguage', () => {
	it('reads Arabic or English from half or more of the letters', () => {
		expect(textLanguage('مرحبا بكم في المنتدى')).toBe('ar');
		expect(textLanguage('Welcome to the forum')).toBe('en');
		// mixed: the script of half or more of the letters wins
		expect(textLanguage('استخدم React مع هذا المشروع')).toBe('ar');
		expect(textLanguage('Use the كتاب library')).toBe('en');
	});

	it('is null without letters or in another script', () => {
		expect(textLanguage('')).toBe(null);
		expect(textLanguage('123 + 456 = 579 !!')).toBe(null);
		expect(textLanguage('٣ ٤ ٥')).toBe(null);
		expect(textLanguage('Привет, как дела')).toBe(null);
	});
});

describe('postLanguage', () => {
	it('leaves out code, math, addresses, tags and mentions', () => {
		const md = [
			'هذا هو الحل',
			'',
			'```js',
			'const answer = computeTheAnswerForEverything(input, options);',
			'```',
			'',
			'استدعِ `someLongFunctionName()` من [هنا](https://example.com/a/very/long/english/path)',
			'وراجع https://developer.mozilla.org/en-US/docs/Web/API/Translator_and_Language_Detector_APIs',
			'شكرًا @someEnglishUsername <span title="English words inside a tag">!</span>',
			'',
			'$$\\int_0^\\infty e^{-x} dx = limit$$'
		].join('\n');
		expect(postLanguage(md)).toBe('ar');
		expect(ownWords('`code words` and $x+y$')).not.toMatch(/code|words/);
	});

	it('keeps "$5 and $10" as text (Pandoc rule for inline math)', () => {
		expect(ownWords('it costs $5 and $10')).toContain('$5 and $10');
		expect(postLanguage('يكلف $5 and $10 فقط')).toBe('ar');
		// a real formula is left out
		expect(ownWords('العلاقة $E=mc^2$ مشهورة')).not.toContain('mc');
	});

	it('is null for a post of code only, or with no letters', () => {
		expect(postLanguage('```\nconst x = 1;\n```')).toBe(null);
		expect(postLanguage('`inline only`')).toBe(null);
		expect(postLanguage('https://example.com/some/english/words')).toBe(null);
		expect(postLanguage('👍 123')).toBe(null);
		expect(postLanguage('')).toBe(null);
	});

	it("reads the reply's own words, not the lines it quotes", () => {
		const reply = '> مرحبا بكم جميعا في هذا المنتدى الرائع والجميل\n\nThanks, glad to be here!';
		expect(postLanguage(reply)).toBe('en');
		// a reply that is only a quote: the quote is what there is
		expect(postLanguage('> مرحبا بكم جميعا')).toBe('ar');
	});
});
