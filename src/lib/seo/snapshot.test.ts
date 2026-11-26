import { describe, expect, it } from 'vitest';
import { removeSnapshot, SNAPSHOT_ID } from './snapshot';

describe('removeSnapshot', () => {
	it('drops the readable copy and the head tags the snapshot added, nothing else', () => {
		document.head.innerHTML = [
			'<meta charset="utf-8">',
			'<link rel="preload" href="/config.json" as="fetch">',
			'<title data-seo>A thread · Montada</title>',
			'<meta data-seo name="description" content="x">',
			'<link data-seo rel="canonical" href="https://forum.example/t/a/b">',
			'<script data-seo type="application/ld+json">{}</script>',
			'<style data-seo>#seo-snapshot{}</style>'
		].join('');
		document.body.innerHTML = `<div style="display: contents"><p>app</p></div><div id="${SNAPSHOT_ID}"><h1>A thread</h1></div>`;

		removeSnapshot(document);

		expect(document.getElementById(SNAPSHOT_ID)).toBeNull();
		expect(document.querySelectorAll('[data-seo]')).toHaveLength(0);
		expect(document.head.querySelectorAll('meta, link')).toHaveLength(2);
		expect(document.body.textContent).toBe('app');
		// a page served without a snapshot: nothing to do
		expect(() => removeSnapshot(document)).not.toThrow();
	});
});
