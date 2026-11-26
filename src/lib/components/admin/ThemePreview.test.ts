import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { setupI18n } from '$lib/i18n';
import { themeFromPreset } from '$lib/theme/presets';
import type { LayoutKey } from '$lib/layouts/keys';
import ThemePreview, { previewCss } from './ThemePreview.svelte';

describe('previewCss', () => {
	const scope = 'montada-preview-abc';

	it('scopes every rule to the pane, never :root or html', () => {
		const css = previewCss(themeFromPreset('ocean'), 'light', scope);
		const selectors = css
			.split('}')
			.map((r) => r.split('{')[0].trim())
			.filter(Boolean);
		expect(selectors.length).toBeGreaterThan(0);
		for (const sel of selectors) {
			for (const part of sel.split(',')) expect(part).toContain(`.${scope}`);
		}
		expect(css).not.toMatch(/:root|(^|[\s,}])html/);
	});

	it('shows the chosen mode in both blocks, whatever the page scheme', () => {
		const t = themeFromPreset('forest');
		t.light.primary = '#123456';
		const light = previewCss(t, 'light', scope);
		const dark = previewCss(t, 'dark', scope);
		expect(light.match(/--primary:#123456/g)).toHaveLength(2);
		expect(dark).not.toContain('--primary:#123456');
		expect(dark.match(new RegExp(`--primary:${t.dark.primary}`, 'g'))).toHaveLength(2);
	});

	it('drops a token value that could break out of the declaration', () => {
		const t = themeFromPreset('mono');
		t.light.primary = 'red;}body{background:url(https://evil.example/x)';
		const css = previewCss(t, 'light', scope);
		expect(css).not.toContain('evil.example');
		expect(css).not.toContain('body{');
	});
});

describe('ThemePreview layouts', () => {
	let app: ReturnType<typeof mount> | null = null;
	beforeAll(async () => {
		await setupI18n('en');
	});
	afterEach(() => {
		if (app) unmount(app);
		app = null;
		document.body.innerHTML = '';
	});

	function draw(layout: LayoutKey, logo: string | null = null) {
		app = mount(ThemePreview, {
			target: document.body,
			props: { theme: themeFromPreset('ocean'), mode: 'light', name: 'Forum', layout, logo }
		});
		flushSync();
	}

	it("draws Saha's sample, not Classic's", () => {
		draw('saha');
		expect(document.querySelector('[data-testid="preview-saha"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="preview-classic"]')).toBeNull();
	});

	it("keeps Classic's sample and leaves Saha's out of it", () => {
		draw('classic');
		expect(document.querySelector('[data-testid="preview-classic"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="preview-saha"]')).toBeNull();
	});

	it("draws Jawab's sample: three rows with answer boxes in three states", () => {
		draw('jawab');
		const root = document.querySelector('[data-testid="preview-jawab"]');
		expect(root).not.toBeNull();
		expect(root!.querySelectorAll('li')).toHaveLength(3);
		expect(root!.querySelectorAll('[data-answer="accepted"]')).toHaveLength(1);
		expect(root!.querySelectorAll('[data-answer="answered"]')).toHaveLength(1);
		expect(root!.querySelectorAll('[data-answer="none"]')).toHaveLength(1);
		expect(document.querySelector('[data-testid="preview-saha"]')).toBeNull();
	});

	it("draws Halqa's sample: a rail, three conversations and the chat's bubbles", () => {
		draw('halqa');
		const root = document.querySelector('[data-testid="preview-halqa"]');
		expect(root).not.toBeNull();
		expect(root!.querySelectorAll('[data-conversation]')).toHaveLength(3);
		expect(root!.querySelectorAll('[data-mine]')).toHaveLength(1);
		expect(document.querySelector('[data-testid="preview-saha"]')).toBeNull();
	});

	it("shows the logo in Saha's header when one is set", () => {
		draw('saha', '/logo.png');
		expect(document.querySelector('img[src="/logo.png"]')).not.toBeNull();
	});
});
