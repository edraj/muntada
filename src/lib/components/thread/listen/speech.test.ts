// The browser's speech synthesis as Listen uses it, against a fake that behaves like Chrome's:
// voices that arrive late (voiceschanged), one utterance said at a time, and cancel() firing an
// "interrupted" error on the cancelled utterance afterwards (and a late end).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	networkVoiceAllowed,
	pickVoice,
	postKey,
	reader,
	speechApi,
	voices
} from './speech.svelte';

const flush = () => new Promise((r) => setTimeout(r, 0));

interface FakeVoice {
	name: string;
	lang: string;
	default: boolean;
	localService: boolean;
	voiceURI: string;
}

const voice = (name: string, lang: string, more: Partial<FakeVoice> = {}) =>
	({ name, lang, default: false, localService: true, voiceURI: name, ...more }) as FakeVoice &
		SpeechSynthesisVoice;

class FakeUtterance extends EventTarget {
	text: string;
	lang = '';
	voice: SpeechSynthesisVoice | null = null;
	constructor(text = '') {
		super();
		this.text = text;
	}
}

/** Installs a fake speechSynthesis; the test ends utterances (`end`) or fails them (`fail`). */
function install(initial: FakeVoice[] = []) {
	let list = initial;
	const spoken: FakeUtterance[] = [];
	let current: FakeUtterance | null = null;
	const fire = (u: FakeUtterance, type: string, extra: object = {}) =>
		u.dispatchEvent(Object.assign(new Event(type), extra));
	const synth = Object.assign(new EventTarget(), {
		cancels: 0,
		getVoices: () => list,
		speak(u: FakeUtterance) {
			// the reader says one at a time: nothing should be queued behind another
			expect(current).toBeNull();
			current = u;
			spoken.push(u);
		},
		cancel() {
			synth.cancels++;
			const was = current;
			current = null;
			// as Chrome: the cancelled utterance hears of it afterwards
			if (was)
				setTimeout(() => {
					fire(was, 'error', { error: 'interrupted' });
					fire(was, 'end');
				}, 0);
		}
	});
	vi.stubGlobal('speechSynthesis', synth);
	vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
	return {
		synth,
		spoken,
		texts: () => spoken.map((u) => u.text),
		/** The current utterance ends; the reader may start the next from its end handler. */
		end() {
			const u = current!;
			current = null;
			fire(u, 'end');
		},
		fail(error = 'synthesis-failed') {
			const u = current!;
			current = null;
			fire(u, 'error', { error });
		},
		get current() {
			return current;
		},
		loadVoices(next: FakeVoice[]) {
			list = next;
			synth.dispatchEvent(new Event('voiceschanged'));
		}
	};
}

const EN = voice('English', 'en-US', { default: true });
const AR = voice('Arabic', 'ar-SA');

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	reader.stop();
	voices.reset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('speechApi', () => {
	it('is null without speech synthesis, or with only part of it', () => {
		vi.stubGlobal('speechSynthesis', undefined);
		expect(speechApi()).toBeNull();
		vi.stubGlobal('speechSynthesis', { speak() {}, cancel() {}, getVoices: () => [] });
		vi.stubGlobal('SpeechSynthesisUtterance', undefined);
		expect(speechApi()).toBeNull();
		install();
		expect(speechApi()).not.toBeNull();
	});
});

describe('pickVoice', () => {
	it('picks by the language’s primary subtag, Android’s en_US too', () => {
		const us = voice('US', 'en_US');
		expect(pickVoice([AR, us], 'en')).toBe(us);
		expect(pickVoice([AR, us], 'ar')).toBe(AR);
		expect(pickVoice([us], 'ar')).toBeNull();
		expect(pickVoice([voice('Odd', 'eng')], 'en')).toBeNull();
		expect(pickVoice([], 'en')).toBeNull();
	});

	it('prefers the browser’s own voices, then its default, then the reader’s languages', () => {
		const network = voice('Network', 'en-US', { localService: false, default: true });
		const gb = voice('GB', 'en-GB');
		const us = voice('US', 'en-US');
		const def = voice('Default', 'en-AU', { default: true });
		expect(pickVoice([network, us], 'en')).toBe(us);
		expect(pickVoice([us, gb, def], 'en', ['en-GB'])).toBe(def);
		expect(pickVoice([us, gb], 'en', ['en-GB', 'en'])).toBe(gb);
		expect(pickVoice([us, gb], 'en')).toBe(us);
		expect(pickVoice([network], 'en')).toBe(network);
	});

	it('never picks a network voice where one may not be used', () => {
		const network = voice('Network', 'en-US', { localService: false, default: true });
		const local = voice('Local', 'en-GB');
		expect(pickVoice([network, local], 'en', ['en-US'], false)).toBe(local);
		expect(pickVoice([network], 'en', [], false)).toBeNull();
		expect(pickVoice([network, AR], 'ar', [], false)).toBe(AR);
	});
});

describe('networkVoiceAllowed', () => {
	it('allows a network voice only for the tiers visitors read', () => {
		for (const tier of ['pub', 'pubreply', 'pubstaff'] as const)
			expect(networkVoiceAllowed(tier, false), tier).toBe(true);
		for (const tier of ['mem', 'memreply', 'memstaff', 'staff', 'priv'] as const)
			expect(networkVoiceAllowed(tier, false), tier).toBe(false);
	});

	it('allows none on a forum that asks a sign-in to read', () => {
		for (const tier of ['pub', 'pubreply', 'pubstaff', 'mem', 'staff'] as const)
			expect(networkVoiceAllowed(tier, true), tier).toBe(false);
	});
});

describe('voices', () => {
	it('are read at once and again when the browser says they changed', () => {
		const fake = install();
		voices.watch();
		expect(voices.list).toEqual([]);
		expect(voices.voiceFor('ar', true)).toBeNull();
		fake.loadVoices([EN, AR]);
		expect(voices.list).toEqual([EN, AR]);
		expect(voices.voiceFor('ar', true)).toBe(AR);
		expect(voices.voiceFor('en', true)).toBe(EN);
	});

	it('leave a network voice out unless it may be used', () => {
		const network = voice('Network', 'en-US', { localService: false });
		const fake = install();
		voices.watch();
		fake.loadVoices([network, AR]);
		expect(voices.voiceFor('en', true)).toBe(network);
		expect(voices.voiceFor('en', false)).toBeNull();
		expect(voices.voiceFor('ar', false)).toBe(AR);
	});

	it('are none where the browser has no speech synthesis', () => {
		vi.stubGlobal('speechSynthesis', undefined);
		voices.watch();
		expect(voices.voiceFor('en', true)).toBeNull();
	});
});

describe('reader', () => {
	it('says the chunks one after another with the voice, then is done', () => {
		const fake = install([EN]);
		reader.read('p1', ['One.', 'Two.', 'Three.'], EN);
		// the first is said straight from the click
		expect(fake.texts()).toEqual(['One.']);
		expect(fake.spoken[0].voice).toBe(EN);
		expect(fake.spoken[0].lang).toBe('en-US');
		expect(reader.reading).toBe('p1');
		fake.end();
		expect(fake.texts()).toEqual(['One.', 'Two.']);
		fake.end();
		expect(fake.texts()).toEqual(['One.', 'Two.', 'Three.']);
		expect(reader.reading).toBe('p1');
		fake.end();
		expect(reader.reading).toBeNull();
		expect(fake.current).toBeNull();
		// done by itself: nothing to cancel
		expect(fake.synth.cancels).toBe(0);
	});

	it('stops mid-chunk: the queue is emptied and the late "interrupted" changes nothing', async () => {
		const fake = install([EN]);
		reader.read('p1', ['One.', 'Two.'], EN);
		reader.stop();
		expect(reader.reading).toBeNull();
		expect(fake.synth.cancels).toBe(1);
		await flush();
		expect(fake.texts()).toEqual(['One.']);
		expect(reader.reading).toBeNull();
		// stopping again, with nothing read, cancels nothing
		reader.stop();
		expect(fake.synth.cancels).toBe(1);
	});

	it('reads one post at a time: another post’s Listen stops the first', async () => {
		const fake = install([EN, AR]);
		reader.read('p1', ['First post.', 'More of it.'], EN);
		reader.read('p2', ['المشاركة الثانية.', 'والمزيد.'], AR);
		expect(reader.reading).toBe('p2');
		expect(fake.synth.cancels).toBe(1);
		expect(fake.texts()).toEqual(['First post.', 'المشاركة الثانية.']);
		expect(fake.spoken[1].lang).toBe('ar-SA');
		expect(fake.spoken[1].voice).toBe(AR);
		// the first post's cancelled utterance fires late: the second reading goes on
		await flush();
		expect(reader.reading).toBe('p2');
		fake.end();
		expect(fake.texts()).toEqual(['First post.', 'المشاركة الثانية.', 'والمزيد.']);
		fake.end();
		expect(reader.reading).toBeNull();
	});

	it('gives an utterance a language tag, also for a voice that says en_US', () => {
		const us = voice('US', 'en_US');
		const fake = install([us]);
		reader.read('p1', ['One.'], us);
		expect(fake.spoken[0].lang).toBe('en-US');
		expect(fake.spoken[0].voice).toBe(us);
	});

	it('is done when the browser fails an utterance', () => {
		const fake = install([EN]);
		reader.read('p1', ['One.', 'Two.'], EN);
		fake.fail();
		expect(reader.reading).toBeNull();
		expect(fake.texts()).toEqual(['One.']);
		expect(console.warn).toHaveBeenCalled();
	});

	it('reads nothing when there is nothing to say', () => {
		const fake = install([EN]);
		reader.read('p1', [], EN);
		expect(reader.reading).toBeNull();
		expect(fake.spoken).toEqual([]);
	});

	it('stops when the page changes, not when only its hash does', () => {
		const fake = install([EN]);
		reader.read('p1', ['One.', 'Two.'], EN);
		reader.leftPage(location.pathname);
		expect(reader.reading).toBe('p1');
		reader.leftPage('/somewhere/else');
		expect(reader.reading).toBeNull();
		expect(fake.synth.cancels).toBe(1);
	});

	it('stops when the page is hidden (left, or put in the back-forward cache)', () => {
		const fake = install([EN]);
		reader.read('p1', ['One.'], EN);
		dispatchEvent(new Event('pagehide'));
		expect(reader.reading).toBeNull();
		expect(fake.synth.cancels).toBe(1);
	});
});

describe('postKey', () => {
	it('names a post by its place', () => {
		expect(postKey({ subpath: '/c/pub/general', shortname: 't1' })).toBe('/c/pub/general/t1');
	});
});
