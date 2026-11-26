import { describe, expect, it } from 'vitest';
import { notificationOptions, readPush, samePage, targetUrl } from './pushWorker';

const SCOPE = 'https://forum.example/';

describe('a push message in the service worker', () => {
	it('reads what montada_push sends', () => {
		const d = readPush(
			{
				title: 'Carol replied to your post',
				body: 'Hello',
				url: '/t/general/t1#r1',
				tag: 'general/t1',
				lang: 'ar'
			},
			'forum.example'
		);
		expect(d).toEqual({
			title: 'Carol replied to your post',
			body: 'Hello',
			url: '/t/general/t1#r1',
			tag: 'general/t1',
			lang: 'ar'
		});
		expect(notificationOptions(d)).toEqual({
			body: 'Hello',
			tag: 'general/t1',
			renotify: true,
			lang: 'ar',
			dir: 'rtl',
			data: { url: '/t/general/t1#r1' }
		});
	});

	it('always has something to show: a title, and the inbox to go to', () => {
		for (const bad of [null, 'text', 42, { title: '   ', url: 7, lang: 'fr' }]) {
			const d = readPush(bad, 'forum.example');
			expect(d.title).toBe('forum.example');
			expect(d.url).toBe('/notifications');
			expect(d.lang).toBe('');
			expect(notificationOptions(d)).toEqual({ body: d.body, data: { url: '/notifications' } });
		}
		expect(readPush({ title: 'x'.repeat(400) }, 'f').title).toHaveLength(300);
	});

	it('opens pages of this site only', () => {
		expect(targetUrl('/t/general/t1#r1', SCOPE)).toBe('https://forum.example/t/general/t1#r1');
		expect(targetUrl('/notifications', 'https://forum.example/app/')).toBe(
			'https://forum.example/app/notifications'
		);
		for (const elsewhere of [
			'https://evil.example/x',
			'//evil.example/x',
			'javascript:alert(1)',
			'',
			null
		])
			expect(targetUrl(elsewhere, SCOPE)).toBe(SCOPE);
	});

	it('finds a window on the same page, whatever its anchor', () => {
		expect(
			samePage('https://forum.example/t/general/t1', 'https://forum.example/t/general/t1#r1')
		).toBe(true);
		expect(
			samePage('https://forum.example/t/general/t1#r0', 'https://forum.example/t/general/t1#r1')
		).toBe(true);
		expect(
			samePage('https://forum.example/t/general/t2', 'https://forum.example/t/general/t1')
		).toBe(false);
	});
});
