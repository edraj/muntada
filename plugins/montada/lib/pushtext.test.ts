// @vitest-environment node
import { describe, expect, it } from 'vitest';
import enEngage from '../../../src/lib/i18n/en/engage.json';
import arEngage from '../../../src/lib/i18n/ar/engage.json';
import enQueue from '../../../src/lib/i18n/en/queue.json';
import arQueue from '../../../src/lib/i18n/ar/queue.json';
import enSusp from '../../../src/lib/i18n/en/suspensions.json';
import arSusp from '../../../src/lib/i18n/ar/suspensions.json';
import enDup from '../../../src/lib/i18n/en/duplicates.json';
import arDup from '../../../src/lib/i18n/ar/duplicates.json';
import enSearch from '../../../src/lib/i18n/en/searchalerts.json';
import arSearch from '../../../src/lib/i18n/ar/searchalerts.json';
import enTopics from '../../../src/lib/i18n/en/followtopics.json';
import arTopics from '../../../src/lib/i18n/ar/followtopics.json';
import { KINDS, PHRASES, QUERY_SHOWN, phraseKey, pushTitle } from './pushtext.mjs';

const I18N: Record<'en' | 'ar', Record<string, Record<string, string>>> = {
	en: {
		engage: enEngage,
		queue: enQueue,
		suspensions: enSusp,
		duplicates: enDup,
		searchalerts: enSearch,
		followtopics: enTopics
	},
	ar: {
		engage: arEngage,
		queue: arQueue,
		suspensions: arSusp,
		duplicates: arDup,
		searchalerts: arSearch,
		followtopics: arTopics
	}
};
const lookup = (l: 'en' | 'ar', key: string) => {
	const [area, k] = key.split('.');
	return I18N[l][area]?.[k];
};

const ACTIONS = [
	null,
	'pinned',
	'locked',
	'deleted',
	'moved',
	'warned',
	'suspended',
	'unsuspended',
	'approved',
	'rejected',
	'published_reply',
	'published_mention',
	'published_quote',
	'something_new'
];

describe('phone notification phrases', () => {
	it("are the app's own, word for word, in English and Arabic", () => {
		for (const l of ['en', 'ar'] as const) {
			expect(Object.keys(PHRASES[l]).sort()).toEqual(Object.keys(PHRASES.en).sort());
			for (const [key, text] of Object.entries(PHRASES[l])) expect(lookup(l, key), key).toBe(text);
		}
	});

	it('cover every notif_ phrase the inbox has', () => {
		for (const [area, msgs] of Object.entries(I18N.en))
			for (const k of Object.keys(msgs).filter((k) => k.startsWith('notif_')))
				expect(PHRASES.en, `${area}.${k}`).toHaveProperty([`${area}.${k}`]);
	});

	it('name a phrase for every kind and moderation action, as the inbox picks it', () => {
		for (const kind of KINDS)
			for (const action of ACTIONS) {
				const key = phraseKey(kind, action);
				expect(key, `${kind}/${action}`).not.toBeNull();
				expect(PHRASES.en[key!], key!).toBeTruthy();
			}
		expect(phraseKey('moderation', 'warned')).toBe('suspensions.notif_warned');
		expect(phraseKey('moderation', 'published_quote')).toBe('queue.notif_published_quote');
		expect(phraseKey('moderation', 'locked')).toBe('engage.notif_moderation_locked');
		expect(phraseKey('moderation', 'something_new')).toBe('engage.notif_moderation');
		expect(phraseKey('reply', 'locked')).toBe('engage.notif_reply');
		expect(phraseKey('duplicate', null)).toBe('duplicates.notif_duplicate');
		expect(phraseKey('duplicate', 'locked')).toBe('duplicates.notif_duplicate');
		expect(phraseKey('poke', null)).toBeNull();
	});

	it('name a new thread where the member follows by what they follow (it reaches phones too)', () => {
		expect(KINDS).toContain('follow_thread');
		expect(pushTitle('en', 'follow_thread', null, 'Carol', { via: 'category' })).toBe(
			'⁨Carol⁩ started a thread in a category you follow'
		);
		expect(pushTitle('ar', 'follow_thread', null, 'كارول', { via: 'tag' })).toBe(
			'⁨كارول⁩ بدأ موضوعًا بوسم تتابعه'
		);
		expect(pushTitle('en', 'follow_thread', null, 'Carol', { via: 'other' })).toBe(
			'⁨Carol⁩ started a thread you follow'
		);
	});

	it('put the actor first, isolated, then the phrase', () => {
		expect(pushTitle('en', 'follow_reply', null, 'Carol')).toBe(
			'⁨Carol⁩ replied in a thread you follow'
		);
		expect(pushTitle('ar', 'mention', null, 'كارول')).toBe('⁨كارول⁩ أشار إليك');
		expect(pushTitle('en', 'poke', null, 'Carol')).toBeNull();
	});

	it("fill a search alert's words in, isolated, on one line and cut", () => {
		expect(phraseKey('follow_search', null)).toBe('searchalerts.notif_follow_search');
		expect(pushTitle('en', 'follow_search', null, 'Carol', { query: ' rice\n cooker ' })).toBe(
			'⁨Carol⁩ started a thread matching ‘⁨rice cooker⁩’'
		);
		expect(pushTitle('ar', 'follow_search', null, 'كارول', { query: 'رز' })).toBe(
			'⁨كارول⁩ بدأ موضوعًا يطابق بحثك «⁨رز⁩»'
		);
		// a `$&` in the words is text, not a replacement pattern
		expect(pushTitle('en', 'follow_search', null, 'C', { query: '$& x' })).toContain('⁨$& x⁩');
		const long = pushTitle('en', 'follow_search', null, 'C', { query: 'y'.repeat(300) })!;
		expect(long).toContain('y'.repeat(QUERY_SHOWN) + '⁩');
		expect(long).not.toContain('y'.repeat(QUERY_SHOWN + 1));
		expect(pushTitle('en', 'follow_search', null, 'C')).toBe('⁨C⁩ started a thread matching ‘⁨⁩’');
	});
});
