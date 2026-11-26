import { describe, expect, it } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import type { ForumSettings, I18nText } from '$lib/model/types';
import { authBrand } from './authBrand';

const settings = (
	o: { title?: I18nText; description?: I18nText; name?: I18nText; tagline?: I18nText } = {}
): ForumSettings => ({
	...defaultSettings({
		name: o.name ?? { en: 'Montada', ar: 'منتدى' },
		locale: 'en',
		preset: 'daftar'
	}),
	tagline: o.tagline ?? {},
	auth_page: { title: o.title ?? {}, description: o.description ?? {} }
});

describe('authBrand', () => {
	it('uses the sign-in page texts in the visitor’s locale', () => {
		const s = settings({
			title: { en: 'Welcome, builders', ar: 'أهلًا بالبنّائين' },
			description: { en: 'Ask, answer, ship.', ar: 'اسأل وأجب.' }
		});
		expect(authBrand(s, 'en', null)).toEqual({
			title: 'Welcome, builders',
			description: 'Ask, answer, ship.',
			logo: null
		});
		expect(authBrand(s, 'ar', null)).toMatchObject({
			title: 'أهلًا بالبنّائين',
			description: 'اسأل وأجب.'
		});
	});

	it('falls back to the other locale when the visitor’s is empty or blank', () => {
		const s = settings({
			title: { en: 'Welcome, builders', ar: '   ' },
			description: { ar: 'اسأل وأجب.' }
		});
		expect(authBrand(s, 'ar', null).title).toBe('Welcome, builders');
		expect(authBrand(s, 'en', null).description).toBe('اسأل وأجب.');
	});

	it('falls back to the forum name, then the tagline, when the texts are empty', () => {
		const s = settings({ tagline: { en: 'Where makers talk', ar: 'حيث يتحدث الصناع' } });
		expect(authBrand(s, 'ar', null)).toEqual({
			title: 'منتدى',
			description: 'حيث يتحدث الصناع',
			logo: null
		});
		// the name and the tagline fall back to their other locale too
		const en = settings({ name: { ar: 'منتدى' }, tagline: { ar: 'حيث يتحدث الصناع' } });
		expect(authBrand(en, 'en', null)).toMatchObject({
			title: 'منتدى',
			description: 'حيث يتحدث الصناع'
		});
	});

	it('has an empty description when neither a description nor a tagline is set', () => {
		const s = settings({ title: { en: 'Hi' }, description: { en: ' ', ar: '' } });
		expect(authBrand(s, 'en', null).description).toBe('');
	});

	it('trims the texts', () => {
		const s = settings({ title: { en: '  Hi  ' }, description: { en: '\nLine one\nLine two\n' } });
		expect(authBrand(s, 'en', null)).toMatchObject({
			title: 'Hi',
			description: 'Line one\nLine two'
		});
	});

	it('gives the uploaded logo, or null for the default mark', () => {
		const s = settings();
		expect(authBrand(s, 'en', 'http://d/logo.png').logo).toBe('http://d/logo.png');
		expect(authBrand(s, 'en', null).logo).toBeNull();
		expect(authBrand(s, 'en', '').logo).toBeNull();
	});
});
