import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { setupI18n } from '$lib/i18n';
import { REACTION_ICON_KEYS } from '$lib/model/reactionIcons';
import ReactionIconPicker from './ReactionIconPicker.svelte';

let comp: ReturnType<typeof mount> | null = null;
let target: HTMLElement;
let value = '';

function render(initial: string, color?: string) {
	value = initial;
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ReactionIconPicker, {
		target,
		props: {
			get value() {
				return value;
			},
			set value(v: string) {
				value = v;
			},
			label: 'Icon for agree',
			color
		}
	});
	flushSync();
}

const trigger = () => target.querySelector('button') as HTMLButtonElement;
const choice = (key: string) =>
	document.body.querySelector(`[data-reaction-icon="${key}"]`) as HTMLButtonElement | null;

beforeAll(async () => {
	await setupI18n('en');
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

describe('ReactionIconPicker', () => {
	it('names its trigger, which shows no icon until one is picked', () => {
		render('');
		expect(trigger().getAttribute('aria-label')).toBe('Icon for agree');
		expect(trigger().querySelector('svg')?.getAttribute('class')).toContain(
			'lucide-face-slightly-smiling-plus'
		);
	});

	it('offers every reaction icon and picks the one clicked', async () => {
		render('');
		trigger().click();
		await tick();
		flushSync();
		for (const key of REACTION_ICON_KEYS) expect(choice(key), key).not.toBeNull();
		expect(choice('rocket')?.getAttribute('aria-pressed')).toBe('false');
		choice('rocket')!.click();
		flushSync();
		expect(value).toBe('rocket');
	});

	it('shows the picked icon on its trigger and marks it in the grid', async () => {
		render('gem');
		expect(trigger().querySelector('svg')?.getAttribute('class')).toContain('lucide-gem');
		trigger().click();
		await tick();
		flushSync();
		expect(choice('gem')?.getAttribute('aria-pressed')).toBe('true');
	});

	it('draws the trigger’s icon in the color given, and plain without one', () => {
		render('gem', 'teal');
		const style = () => trigger().querySelector('svg')?.getAttribute('style')?.replace(/\s/g, '');
		expect(style()).toContain('--reaction-light:#008779');
		expect(style()).toContain('color:var(--reaction)');
		if (comp) unmount(comp);
		target.remove();
		render('gem', 'plain');
		expect(trigger().querySelector('svg')?.getAttribute('style')).toBeNull();
	});
});
