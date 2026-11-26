import { describe, expect, it } from 'vitest';
import {
	acceptFor,
	countFiles,
	DEFAULT_FILES,
	downloadName,
	extOf,
	FILE_PLACEHOLDER,
	fileMark,
	filePlaceholder,
	fileRefusal,
	filesErrors,
	filesSettings,
	fileToken,
	formatSize,
	isAudioExt,
	isPlainText,
	isStoredFileExt,
	lookOf,
	plainName,
	tokenName,
	uploadForm,
	voiceExt,
	clock,
	type FilesSettings
} from './files';

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(32).fill(0)]);
const text = (s: string) => new TextEncoder().encode(s);
const PDF = text('%PDF-1.7\n');
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04);
const CFB = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
const MP3 = text('ID3\u0003');
const FRAME = bytes(0xff, 0xfb, 0x90);
const OGG = text('OggS');
const WAV = new Uint8Array([...text('RIFF'), 0, 0, 0, 0, ...text('WAVE')]);
const FLAC = text('fLaC');
const M4A = new Uint8Array([0, 0, 0, 0x20, ...text('ftypM4A ')]);
const WEBM = bytes(0x1a, 0x45, 0xdf, 0xa3);
const EXE = bytes(0x4d, 0x5a, 0x90);

const on: FilesSettings = { ...DEFAULT_FILES, on: true, kinds: [...DEFAULT_FILES.kinds] };
const f = (name: string, size = 1000) => ({ name, size });

describe('filesSettings', () => {
	it('reads a missing or broken setting as off, with every kind, 10 MB, all members', () => {
		for (const raw of [undefined, null, 'x', [], {}])
			expect(filesSettings(raw)).toEqual({
				on: false,
				kinds: ['pdf', 'office', 'text', 'zip', 'audio'],
				max_mb: 10,
				who: 'members'
			});
	});
	it('keeps a stored setting, dropping unknown kinds and a size out of range', () => {
		expect(
			filesSettings({ on: true, kinds: ['audio', 'svg', 'pdf'], max_mb: 3, who: 'trusted' })
		).toEqual({ on: true, kinds: ['pdf', 'audio'], max_mb: 3, who: 'trusted' });
		expect(filesSettings({ on: true, kinds: [], max_mb: 0.5, who: 'x' })).toEqual({
			on: true,
			kinds: [],
			max_mb: 10,
			who: 'members'
		});
		expect(filesSettings({ max_mb: 501 }).max_mb).toBe(10);
	});
});

describe('filesErrors', () => {
	it('accepts no setting, and a whole one', () => {
		expect(filesErrors(undefined, null)).toEqual([]);
		expect(filesErrors(on, 50)).toEqual([]);
	});
	it('refuses a size over dmart’s limit (or 500 when unknown), not whole, or under 1', () => {
		expect(filesErrors({ ...on, max_mb: 51 }, 50)).toEqual(['attachfiles.err_max_mb']);
		expect(filesErrors({ ...on, max_mb: 501 }, null)).toEqual(['attachfiles.err_max_mb']);
		expect(filesErrors({ ...on, max_mb: 2.5 }, 50)).toEqual(['attachfiles.err_max_mb']);
		expect(filesErrors({ ...on, max_mb: 0 }, 50)).toEqual(['attachfiles.err_max_mb']);
	});
	it('refuses unknown kinds, none while on, and an unknown audience', () => {
		expect(filesErrors({ ...on, kinds: ['pdf', 'svg'] }, 50)).toEqual(['attachfiles.err_kinds']);
		expect(filesErrors({ ...on, kinds: [] }, 50)).toEqual(['attachfiles.err_no_kinds']);
		expect(filesErrors({ ...on, on: false, kinds: [] }, 50)).toEqual([]);
		expect(filesErrors({ ...on, who: 'everyone' as never }, 50)).toEqual(['attachfiles.err_who']);
	});
});

describe('fileRefusal', () => {
	it('accepts each allowed kind when its bytes are that kind', () => {
		const cases: [string, Uint8Array][] = [
			['Report.PDF', PDF],
			['a.docx', ZIP],
			['a.xlsx', ZIP],
			['a.pptx', ZIP],
			['a.odt', ZIP],
			['a.ods', ZIP],
			['a.odp', ZIP],
			['a.doc', CFB],
			['a.xls', CFB],
			['a.ppt', CFB],
			['notes.txt', text('hello\nمرحبا\n')],
			['a.zip', ZIP],
			['a.mp3', MP3],
			['b.mp3', FRAME],
			['a.ogg', OGG],
			['a.oga', OGG],
			['a.opus', OGG],
			['a.wav', WAV],
			['a.flac', FLAC],
			['a.m4a', M4A],
			['a.webm', WEBM]
		];
		for (const [name, head] of cases) expect(fileRefusal(f(name), head, on), name).toBeNull();
	});

	it('refuses pages, SVG, XML, scripts and programs by name, whatever their bytes', () => {
		for (const name of ['a.html', 'a.HTM', 'a.svg', 'a.xml', 'a.js', 'a.mjs', 'a.exe', 'a.xhtml'])
			expect(fileRefusal(f(name), PDF, on), name).toBe('refused');
	});

	it('refuses an extension no kind has, and a kind that is not allowed', () => {
		expect(fileRefusal(f('a.png'), PDF, on)).toBe('kind');
		expect(fileRefusal(f('noext'), PDF, on)).toBe('kind');
		expect(fileRefusal(f('a.pdf'), PDF, { ...on, kinds: ['audio'] })).toBe('kind');
	});

	it('refuses a file whose bytes are not what its name says', () => {
		expect(fileRefusal(f('a.pdf'), text('<html><script>x</script>'), on)).toBe('mismatch');
		expect(fileRefusal(f('a.docx'), PDF, on)).toBe('mismatch');
		expect(fileRefusal(f('a.mp3'), EXE, on)).toBe('mismatch');
		expect(fileRefusal(f('a.zip'), EXE, on)).toBe('mismatch');
		expect(fileRefusal(f('a.txt'), text('<!DOCTYPE html><p>x'), on)).toBe('mismatch');
		expect(fileRefusal(f('a.txt'), text('  <svg onload=x>'), on)).toBe('mismatch');
		expect(fileRefusal(f('a.txt'), bytes(0x41, 0), on)).toBe('mismatch');
	});

	it('refuses when off, empty, or over the size limit', () => {
		expect(fileRefusal(f('a.pdf'), PDF, { ...on, on: false })).toBe('off');
		expect(fileRefusal(f('a.pdf', 0), PDF, on)).toBe('empty');
		expect(fileRefusal(f('a.pdf', 10 * 1024 * 1024 + 1), PDF, on)).toBe('too_large');
		expect(fileRefusal(f('a.pdf', 10 * 1024 * 1024), PDF, on)).toBeNull();
	});
});

describe('isPlainText', () => {
	it('takes UTF-8 with a character cut at the end of the sample, and a BOM', () => {
		const ar = text('سلام');
		expect(isPlainText(ar.subarray(0, ar.length - 1))).toBe(true);
		expect(isPlainText(new Uint8Array([0xef, 0xbb, 0xbf, ...text('hi')]))).toBe(true);
	});
	it('refuses bytes that are not UTF-8', () => {
		expect(isPlainText(new Uint8Array([0x41, 0xc3, 0x28, 0x41]))).toBe(false);
	});
});

describe('uploadForm', () => {
	it('sends a fixed name and the type dmart stores each kind best under', () => {
		expect(uploadForm('My Report.pdf')).toEqual({
			ext: 'pdf',
			file: 'file.pdf',
			type: 'application/pdf'
		});
		expect(uploadForm('x.DOCX')).toEqual({
			ext: 'docx',
			file: 'file.docx',
			type: 'application/octet-stream'
		});
		expect(uploadForm('x.txt')?.type).toBe('text/plain');
		expect(uploadForm('x.zip')?.type).toBe('application/zip');
		// stored as `audio`, served by extension
		for (const e of ['mp3', 'm4a', 'wav', 'flac', 'ogg'])
			expect(uploadForm(`x.${e}`)?.type).toBe('audio/mpeg');
		// Ogg Opus is stored as .ogg; WebM keeps its own type (dmart serves it as video/webm)
		expect(uploadForm('x.opus')).toEqual({ ext: 'ogg', file: 'file.ogg', type: 'audio/mpeg' });
		expect(uploadForm('x.webm')).toEqual({ ext: 'webm', file: 'file.webm', type: 'audio/webm' });
		expect(uploadForm('x.html')).toBeNull();
	});
});

describe('tokens', () => {
	const url = 'http://d/managed/payload/media/s/c/pub/g/t1/ab12.pdf';
	it('builds a link marked as a file or a voice note, with a safe name', () => {
		expect(fileToken('Q3 [final] (2).pdf', url, 1234.4)).toBe(
			`[Q3 \\[final\\] \\(2\\).pdf](${url}#file=1234)`
		);
		expect(tokenName('Report_Q3_*v2*  $5.pdf')).toBe('Report\\_Q3\\_\\*v2\\* \\$5.pdf');
		expect(plainName(tokenName('a_[b]|c.txt'))).toBe('a_[b]|c.txt');
		expect(fileToken('Voice note', url.replace('.pdf', '.webm'), 99, true)).toBe(
			`[Voice note](${url.replace('.pdf', '.webm')}#voice=99)`
		);
		expect(tokenName('  ')).toBe('file');
	});
	it('reads a mark back, and nothing else', () => {
		expect(fileMark('#file=1234')).toEqual({ size: 1234, voice: false });
		expect(fileMark('#voice=7')).toEqual({ size: 7, voice: true });
		for (const h of ['', '#file=', '#file=-1', '#file=1x', '#x=1', '#file=1234567890123'])
			expect(fileMark(h), h).toBeNull();
	});
	it('counts the file links and queued files in a text, not pictures or other links', () => {
		const md = [
			`[a.pdf](${url}#file=1)`,
			`[v](${url.replace('.pdf', '.ogg')}#voice=2)`,
			filePlaceholder('3', 'b.zip'),
			'![p](pending:4)',
			`![p](${url.replace('.pdf', '.png')})`,
			`[plain](${url})`,
			'[elsewhere](https://example.com/x.pdf#file=1)'
		].join('\n');
		expect(countFiles(md)).toBe(3);
		expect([...md.matchAll(FILE_PLACEHOLDER)].map((m) => [m[1], m[2]])).toEqual([['b.zip', '3']]);
	});
});

describe('extensions and looks', () => {
	it('knows the stored extensions and how each looks', () => {
		expect(extOf('a.b.PDF')).toBe('pdf');
		expect(extOf('README')).toBe('');
		expect(isStoredFileExt('ogg')).toBe(true);
		expect(isStoredFileExt('html')).toBe(false);
		expect(isStoredFileExt('png')).toBe(false);
		expect(lookOf('xlsx')).toBe('sheet');
		expect(lookOf('odp')).toBe('slides');
		expect(lookOf('doc')).toBe('doc');
		expect(isAudioExt('webm')).toBe(true);
		expect(isAudioExt('pdf')).toBe(false);
	});
	it('accepts the allowed kinds’ extensions in the picker', () => {
		expect(acceptFor(['pdf', 'zip'])).toBe('.pdf,.zip');
		expect(acceptFor(['text'])).toBe('.txt');
	});
});

describe('formatting', () => {
	it('formats sizes in the reader’s language', () => {
		expect(formatSize(820, 'en')).toBe('820 bytes');
		expect(formatSize(12.3 * 1024, 'en')).toBe('12.3 kB');
		expect(formatSize(4 * 1024 * 1024, 'en')).toBe('4 MB');
		expect(formatSize(2048, 'ar')).toMatch(/كيلوبايت/);
	});
	it('names a download with its stored extension', () => {
		expect(downloadName('Report.pdf', 'pdf')).toBe('Report.pdf');
		expect(downloadName('Voice note', 'webm')).toBe('Voice note.webm');
		expect(downloadName('a/b:c', 'txt')).toBe('a b c.txt');
		expect(downloadName('', 'zip')).toBe('file.zip');
	});
	it('maps a recorder’s type to an extension, and times as m:ss', () => {
		expect(voiceExt('audio/webm;codecs=opus')).toBe('webm');
		expect(voiceExt('audio/ogg; codecs=opus')).toBe('ogg');
		expect(voiceExt('audio/mp4')).toBe('m4a');
		expect(voiceExt('audio/x-unknown')).toBeNull();
		expect(clock(0)).toBe('0:00');
		expect(clock(299.9)).toBe('4:59');
		expect(clock(300)).toBe('5:00');
	});
});
