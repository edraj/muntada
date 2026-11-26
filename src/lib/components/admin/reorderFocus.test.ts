import { afterEach, describe, expect, it } from 'vitest';
import { refocusReorder } from './reorderFocus';

/** A list row as the reorderable lists render it: up, down, then the Edit link. */
function row(id: string, o: { up?: boolean; down?: boolean } = {}) {
	const li = document.createElement('li');
	li.id = id;
	li.innerHTML = `
		<button data-reorder="up" ${o.up === false ? 'disabled' : ''}>up</button>
		<button data-reorder="down" ${o.down === false ? 'disabled' : ''}>down</button>
		<a href="/x" data-edit>edit</a>`;
	document.body.append(li);
	return {
		up: li.querySelector<HTMLElement>('[data-reorder="up"]')!,
		down: li.querySelector<HTMLElement>('[data-reorder="down"]')!,
		edit: li.querySelector<HTMLElement>('[data-edit]')!
	};
}

afterEach(() => {
	document.body.innerHTML = '';
});

describe('refocusReorder', () => {
	it('puts the focus back on the arrow that moved the row', async () => {
		const r = row('tag-a');
		await refocusReorder('tag-a', 'down');
		expect(document.activeElement).toBe(r.down);
	});

	it('takes the other arrow when that one no longer applies, then the Edit link', async () => {
		const first = row('tag-first', { up: false });
		await refocusReorder('tag-first', 'up');
		expect(document.activeElement).toBe(first.down);
		(document.activeElement as HTMLElement).blur();
		const only = row('tag-only', { up: false, down: false });
		await refocusReorder('tag-only', 'up');
		expect(document.activeElement).toBe(only.edit);
	});

	it('leaves a focus the admin already moved elsewhere alone', async () => {
		row('tag-a');
		const other = document.createElement('input');
		document.body.append(other);
		other.focus();
		await refocusReorder('tag-a', 'up');
		expect(document.activeElement).toBe(other);
	});

	it('does nothing for a row that is not shown', async () => {
		await refocusReorder('tag-gone', 'up');
		expect(document.activeElement).toBe(document.body);
	});
});
