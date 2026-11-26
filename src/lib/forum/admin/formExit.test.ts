import { beforeEach, describe, expect, it, vi } from 'vitest';

/* The page's lifecycle, driven by the test: the last afterNavigate and onDestroy callbacks. */
const life = vi.hoisted(() => ({
	afterNavigate: null as null | ((nav: { from: { url: URL } | null }) => void),
	destroy: null as null | (() => void),
	goto: vi.fn(async () => {})
}));

vi.mock('$app/navigation', () => ({
	afterNavigate: (fn: (nav: { from: { url: URL } | null }) => void) => {
		life.afterNavigate = fn;
	},
	goto: life.goto
}));
vi.mock('svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('svelte')>()),
	onDestroy: (fn: () => void) => {
		life.destroy = fn;
	}
}));

import { formExit } from './formExit.svelte';

const arrived = (from: string | null) =>
	life.afterNavigate!({ from: from ? { url: new URL(from, 'http://forum.test') } : null });

let back: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	life.afterNavigate = null;
	life.destroy = null;
	life.goto.mockClear();
	back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
	back.mockClear();
});

describe('formExit', () => {
	it('Cancel steps back in history when the form was opened from its list, on any page', () => {
		for (const prev of ['/admin/groups', '/admin/groups/', '/admin/groups?page=3#group-g1']) {
			const exit = formExit('groups', () => 3);
			arrived(prev);
			exit.cancel();
		}
		expect(back).toHaveBeenCalledTimes(3);
		expect(life.goto).not.toHaveBeenCalled();
	});

	it('Cancel opens the list page it came from otherwise (a direct load, another page)', () => {
		const exit = formExit('groups', () => 2);
		arrived(null);
		exit.cancel();
		expect(life.goto).toHaveBeenLastCalledWith('/admin/groups?page=2', { replaceState: true });
		arrived('/admin/tags');
		exit.cancel();
		arrived('/admin/groups/gabc12345');
		exit.cancel();
		expect(life.goto).toHaveBeenCalledTimes(3);
		expect(back).not.toHaveBeenCalled();
	});

	it('reads the list page when it leaves, not when the page opened', () => {
		let from = 1;
		const exit = formExit('tags', () => from);
		arrived(null);
		from = 4;
		exit.cancel();
		expect(life.goto).toHaveBeenLastCalledWith('/admin/tags?page=4', { replaceState: true });
	});

	it('after a save, goes to the page that shows the item, scrolled to it, and stops asking', () => {
		const exit = formExit('groups', () => 1);
		expect(exit.done).toBe(false);
		exit.finish(2, 'gabc12345');
		expect(exit.done).toBe(true);
		expect(life.goto).toHaveBeenLastCalledWith('/admin/groups?page=2#group-gabc12345', {
			replaceState: true
		});
	});

	it('after a delete, goes back to the list page it came from', () => {
		const exit = formExit('groups', () => 3);
		exit.deleted();
		expect(exit.done).toBe(true);
		expect(life.goto).toHaveBeenLastCalledWith('/admin/groups?page=3', { replaceState: true });
	});

	it('once the page is gone, a save or delete that ends late takes no one anywhere', () => {
		const exit = formExit('groups', () => 1);
		life.destroy!();
		exit.finish(1, 'gabc12345');
		exit.deleted();
		expect(exit.done).toBe(true);
		expect(life.goto).not.toHaveBeenCalled();
	});
});
