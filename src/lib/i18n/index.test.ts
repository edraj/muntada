import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';
import { addAdminMessages, ADMIN_AREAS } from './admin';
import { addClassicMessages, CLASSIC_AREAS } from './classic';
import { addHalqaMessages, HALQA_AREAS } from './halqa';
import { addJawabMessages, JAWAB_AREAS } from './jawab';
import { addSahaMessages, SAHA_AREAS } from './saha';
import { CORE_AREAS, dirFor, setLocale, setupI18n } from './index';

type Tree = { [k: string]: string | Tree };

const en = import.meta.glob<Tree>('./en/*.json', { eager: true, import: 'default' });
const ar = import.meta.glob<Tree>('./ar/*.json', { eager: true, import: 'default' });

const area = (path: string) =>
	path
		.split('/')
		.pop()!
		.replace(/\.json$/, '');
const byArea = (files: Record<string, Tree>) =>
	Object.fromEntries(Object.entries(files).map(([p, v]) => [area(p), v]));

function flatten(t: Tree, prefix = ''): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(t)) {
		const key = prefix ? `${prefix}.${k}` : k;
		if (v !== null && typeof v === 'object') Object.assign(out, flatten(v, key));
		else out[key] = v;
	}
	return out;
}

/** ICU argument names used by a message ({name}, {count, plural, …}, nested ones too). */
function icuArgs(message: string): string[] {
	const out = new Set<string>();
	const walk = (els: MessageFormatElement[]) => {
		for (const el of els) {
			if (el.type === TYPE.tag) walk(el.children);
			if (el.type !== TYPE.literal && 'value' in el) out.add(el.value);
			if (el.type === TYPE.select || el.type === TYPE.plural) {
				for (const opt of Object.values(el.options)) walk(opt.value);
			}
		}
	};
	walk(parse(message));
	return [...out].sort();
}

const EN = byArea(en);
const AR = byArea(ar);

describe('dirFor', () => {
	it('is rtl for Arabic and ltr for English', () => {
		expect(dirFor('ar')).toBe('rtl');
		expect(dirFor('en')).toBe('ltr');
	});
});

describe('message parity', () => {
	it('both locales have the same area files', () => {
		expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
		expect(Object.keys(EN)).toContain('common');
	});

	it.each(Object.keys(EN))('%s: every en key exists in ar and the reverse', (name) => {
		const e = Object.keys(flatten(EN[name] ?? {})).sort();
		const a = Object.keys(flatten(AR[name] ?? {})).sort();
		expect(
			a.filter((k) => !e.includes(k)),
			`${name}: only in ar`
		).toEqual([]);
		expect(
			e.filter((k) => !a.includes(k)),
			`${name}: only in en`
		).toEqual([]);
	});

	it.each(Object.keys(EN))('%s: en and ar use the same ICU placeholders (M6)', (name) => {
		const e = flatten(EN[name] ?? {});
		const a = flatten(AR[name] ?? {});
		expect(a).toBeTypeOf('object');
		for (const key of Object.keys(e).filter((k) => k in a)) {
			expect(icuArgs(String(a[key])), `${name}.${key}`).toEqual(icuArgs(String(e[key])));
		}
	});

	it('the placeholder check sees nested plural arguments', () => {
		expect(icuArgs('{n, plural, one {# by {who}} other {# by {who}}} in {where}')).toEqual([
			'n',
			'where',
			'who'
		]);
	});

	it.each(Object.keys(EN))('%s: every message is a non-empty string', (name) => {
		expect(AR[name]).toBeTypeOf('object');
		for (const t of [EN[name], AR[name]]) {
			for (const [k, v] of Object.entries(flatten(t ?? {}))) {
				expect(typeof v === 'string' && v.trim() !== '', `${name}.${k}`).toBe(true);
			}
		}
	});
});

describe('Arabic counts (review M10)', () => {
	// one, two, few (3–10), many (11–99) and other (100+) each get their own wording
	it.each([
		'lists.new_replies',
		'pages.follow_group',
		'shell.unread_count',
		'engage.bell_unread',
		'engage.and_more',
		'thread.side_count'
	])('%s picks an ICU plural form per count', async (key) => {
		await setupI18n('ar');
		await expectArabicForms(key);
	});
});

/** `key` in Arabic: one ICU plural form per count, with the digits passed in (`n`). */
async function expectArabicForms(key: string): Promise<void> {
	setLocale('ar');
	await Promise.resolve();
	const say = (count: number) =>
		get(_)(key, { values: { count, n: String(count), users: 'سعيد' } });
	// the wording apart from the number: dual, few, many and other all differ, and so do one
	// and few
	const words = (count: number) => say(count).replace(/\d+/g, '#');
	const forms = [2, 3, 11, 100].map(words);
	expect(new Set(forms).size, forms.join(' | ')).toBe(4);
	expect(words(1)).not.toBe(words(3));
	// the digits are the ones passed in (Latin), never re-formatted
	expect(say(11)).toContain('11');
}

describe('core, admin, Classic, Saha, Jawab and Halqa areas', () => {
	it('split the area files between them, each file once', () => {
		expect(
			[
				...CORE_AREAS,
				...ADMIN_AREAS,
				...CLASSIC_AREAS,
				...SAHA_AREAS,
				...JAWAB_AREAS,
				...HALQA_AREAS
			].sort()
		).toEqual(Object.keys(EN).sort());
		expect(CORE_AREAS.filter((a) => ADMIN_AREAS.includes(a))).toEqual([]);
		expect(CLASSIC_AREAS).toEqual(['classic']);
		expect(SAHA_AREAS).toEqual(['saha']);
		expect(JAWAB_AREAS).toEqual(['jawab']);
		expect(HALQA_AREAS).toEqual(['halqa']);
		expect(CORE_AREAS.filter((a) => HALQA_AREAS.includes(a))).toEqual([]);
		expect(ADMIN_AREAS.filter((a) => HALQA_AREAS.includes(a))).toEqual([]);
		expect(CORE_AREAS.filter((a) => CLASSIC_AREAS.includes(a))).toEqual([]);
		expect(CORE_AREAS.filter((a) => SAHA_AREAS.includes(a))).toEqual([]);
		expect(ADMIN_AREAS.filter((a) => SAHA_AREAS.includes(a))).toEqual([]);
		expect(CORE_AREAS.filter((a) => JAWAB_AREAS.includes(a))).toEqual([]);
		expect(ADMIN_AREAS.filter((a) => JAWAB_AREAS.includes(a))).toEqual([]);
		expect(ADMIN_AREAS.filter((a) => CLASSIC_AREAS.includes(a))).toEqual([]);
		expect(ADMIN_AREAS).toEqual(
			expect.arrayContaining(['admin', 'customize', 'membertags', 'roles', 'setup'])
		);
		expect(CORE_AREAS).toEqual(expect.arrayContaining(['common', 'moderation', 'post']));
	});

	it('setupI18n leaves the admin areas out until addAdminMessages adds them', async () => {
		await setupI18n('en');
		expect(get(_)('setup.title')).toBe('setup.title');
		addAdminMessages();
		expect(get(_)('setup.title')).toBe(EN.setup.title);
		setLocale('ar');
		await Promise.resolve();
		expect(get(_)('setup.title')).toBe(AR.setup.title);
		setLocale('en');
	});

	it('setupI18n leaves the Classic area out until addClassicMessages adds it', async () => {
		await setupI18n('en');
		expect(get(_)('classic.thread.quick_reply')).toBe('classic.thread.quick_reply');
		addClassicMessages();
		expect(get(_)('classic.thread.quick_reply')).toBe('Quick reply');
		setLocale('ar');
		await Promise.resolve();
		expect(get(_)('classic.thread.quick_reply')).toBe('رد سريع');
		setLocale('en');
	});
});

describe('Saha area', () => {
	it('setupI18n leaves the Saha area out until addSahaMessages adds it', async () => {
		await setupI18n('en');
		expect(get(_)('saha.thread.in_thread')).toBe('saha.thread.in_thread');
		addSahaMessages();
		expect(get(_)('saha.thread.in_thread')).toBe('In this thread');
		setLocale('ar');
		await Promise.resolve();
		expect(get(_)('saha.thread.in_thread')).toBe('في هذا الموضوع');
		setLocale('en');
	});
});

describe('Jawab area', () => {
	it('setupI18n leaves the Jawab area out until addJawabMessages adds it', async () => {
		await setupI18n('en');
		expect(get(_)('jawab.thread.helpful')).toBe('jawab.thread.helpful');
		addJawabMessages();
		expect(get(_)('jawab.thread.helpful')).toBe('Helpful');
		setLocale('ar');
		await Promise.resolve();
		expect(get(_)('jawab.thread.helpful')).toBe('مفيد');
		setLocale('en');
	});
});

describe('Halqa area', () => {
	it('setupI18n leaves the Halqa area out until addHalqaMessages adds it', async () => {
		await setupI18n('en');
		expect(get(_)('halqa.shell.conversations')).toBe('halqa.shell.conversations');
		addHalqaMessages();
		expect(get(_)('halqa.shell.conversations')).toBe('Conversations');
		setLocale('ar');
		await Promise.resolve();
		expect(get(_)('halqa.shell.conversations')).toBe('المحادثات');
		setLocale('en');
	});
});

describe('setupI18n / setLocale', () => {
	it('registers areas as namespaces and mirrors the locale on <html>', async () => {
		localStorage.clear();
		await setupI18n('en');
		expect(get(_)('common.sign_in')).toBe(EN.common.sign_in);
		expect(document.documentElement.lang).toBe('en');
		expect(document.documentElement.dir).toBe('ltr');

		setLocale('ar');
		await Promise.resolve();
		expect(get(_)('common.sign_in')).toBe(AR.common.sign_in);
		expect(document.documentElement.dir).toBe('rtl');
		expect(document.documentElement.lang).toBe('ar');
		expect(localStorage.getItem('montada.locale')).toBe('ar');
	});
});

// After the area checks above, which need the Classic area not added yet.
describe('Arabic counts in the Classic area', () => {
	it.each([
		'classic.lists.forums_count',
		'classic.lists.threads_total',
		'classic.lists.replies_total'
	])('%s picks an ICU plural form per count', async (key) => {
		await setupI18n('ar');
		addClassicMessages();
		await expectArabicForms(key);
	});
});
