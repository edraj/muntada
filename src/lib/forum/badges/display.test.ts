import { describe, expect, it } from 'vitest';
import type { MemberTag } from '$lib/model/types';
import { defaultMemberTags } from '$lib/model/defaults';
import { builtinNames, tagName, tagNames } from './display';

const tag = (key: string, name: MemberTag['name']): MemberTag => ({
	key,
	builtin: false,
	name,
	color: '#126b3e'
});

describe('tagName', () => {
	it('shows the name in the UI language', () => {
		const t = tag('tsponsor1', { en: 'Sponsor', ar: 'راعٍ' });
		expect(tagName(t, 'en')).toBe('Sponsor');
		expect(tagName(t, 'ar')).toBe('راعٍ');
	});

	it('a chip shows the Arabic name when the English one is empty, and vice versa', () => {
		const arOnly = tag('tfounder1', { en: '', ar: 'مؤسس' });
		const enOnly = tag('tfan00001', { en: 'Fan', ar: '' });
		expect(tagName(arOnly, 'en')).toBe('مؤسس');
		expect(tagName(enOnly, 'ar')).toBe('Fan');
		// a missing (not just empty) name falls back the same way
		expect(tagName(tag('tx0000001', { ar: 'قديم' }), 'en')).toBe('قديم');
		expect(tagName(tag('tx0000002', { en: 'Old' }), 'ar')).toBe('Old');
	});

	it('falls back to the key when both names are empty or blank', () => {
		expect(tagName(tag('tabc12345', { en: '', ar: '' }), 'en')).toBe('tabc12345');
		expect(tagName(tag('tabc12345', {}), 'ar')).toBe('tabc12345');
		expect(tagName(tag('tabc12345', { en: '   ', ar: ' ' }), 'en')).toBe('tabc12345');
	});

	it('skips a blank name in the UI language for a real one in the other', () => {
		expect(tagName(tag('tabc12345', { en: '  ', ar: 'داعم' }), 'en')).toBe('داعم');
		expect(tagName(tag('tabc12345', { en: ' Backer ', ar: '' }), 'ar')).toBe('Backer');
	});
});

describe('tagNames', () => {
	const tags = [
		tag('mod', { en: 'Mod', ar: 'مشرف' }),
		tag('author', { en: 'Author', ar: 'صاحب الموضوع' }),
		tag('tsponsor1', { en: 'Sponsor', ar: '' })
	];

	it('lists every name in display order, comma-separated in the UI language', () => {
		expect(tagNames(tags, 'en')).toBe('Mod, Author, Sponsor');
		expect(tagNames(tags, 'ar')).toBe('مشرف، صاحب الموضوع، Sponsor');
	});

	it('is empty for no tags', () => {
		expect(tagNames([], 'en')).toBe('');
	});
});

describe('builtinNames (final review: renamed built-ins in the hints)', () => {
	/** Without the bidi isolates around each name. */
	const plain = (s: string) => s.replace(/[\u2068\u2069]/g, '');
	const sponsor = tag('tsponsor1', { en: 'Sponsor', ar: 'راعٍ' });

	it('lists the built-ins by their current names, in settings order, custom tags left out', () => {
		const order = [sponsor, ...defaultMemberTags()];
		expect(plain(builtinNames(order, 'en'))).toBe('Admin, Mod, and Author');
		expect(plain(builtinNames(order, 'ar'))).toBe('«مدير» و«مشرف» و«صاحب الموضوع»');
	});

	it('uses a renamed built-in name, and the settings order', () => {
		const [admin, mod, author] = defaultMemberTags();
		const order = [author, { ...admin, name: { en: 'Staff', ar: 'الطاقم' } }, mod];
		expect(plain(builtinNames(order, 'en'))).toBe('Author, Staff, and Mod');
		expect(plain(builtinNames(order, 'ar'))).toBe('«صاحب الموضوع» و«الطاقم» و«مشرف»');
	});

	it('isolates each name, so a name in the other script keeps the sentence in order', () => {
		const out = builtinNames(defaultMemberTags(), 'ar');
		expect(out.match(/\u2068/g)).toHaveLength(3);
		expect(out.match(/\u2069/g)).toHaveLength(3);
	});
});
