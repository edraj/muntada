import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { setupI18n } from '$lib/i18n';
import { addAdminMessages } from '$lib/i18n/admin';
import { REACTION_COLOR_KEYS } from '$lib/model/reactionColors';
import ReactionColorPicker from './ReactionColorPicker.svelte';

let comp: ReturnType<typeof mount> | null = null;
let target: HTMLElement;
let value = '';

function render(initial: string) {
	value = initial;
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ReactionColorPicker, {
		target,
		props: {
			get value() {
				return value;
			},
			set value(v: string) {
				value = v;
			},
			label: 'Color of like'
		}
	});
	flushSync();
}

const trigger = () => target.querySelector('button') as HTMLButtonElement;
const swatch = (key: string) =>
	document.body.querySelector(`[data-reaction-color="${key}"]`) as HTMLButtonElement | null;
async function open() {
	trigger().click();
	await tick();
	flushSync();
}

beforeAll(async () => {
	await setupI18n('en');
	addAdminMessages();
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('ReactionColorPicker', () => {
	it('names its trigger and shows the chosen color on it', () => {
		render('teal');
		expect(trigger().getAttribute('aria-label')).toBe('Color of like');
		const dot = trigger().querySelector('.reaction-color');
		expect(dot?.getAttribute('style')?.replace(/\s/g, '')).toContain('--reaction-light:#008779');
	});

	it('shows plain without a color dot', () => {
		render('plain');
		expect(trigger().querySelector('.reaction-color')).toBeNull();
	});

	it('offers plain and the 31 colors by name and picks the one clicked', async () => {
		render('plain');
		await open();
		for (const key of REACTION_COLOR_KEYS) expect(swatch(key), key).not.toBeNull();
		expect(document.body.querySelectorAll('[data-reaction-color]')).toHaveLength(32);
		expect(swatch('plain')?.getAttribute('aria-label')).toBe('Plain');
		expect(swatch('maroon')?.getAttribute('aria-label')).toBe('Maroon');
		expect(swatch('plain')?.getAttribute('aria-pressed')).toBe('true');
		expect(swatch('rose')?.getAttribute('aria-pressed')).toBe('false');
		swatch('rose')!.click();
		flushSync();
		expect(value).toBe('rose');
	});
});
