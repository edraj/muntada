// The "edited" mark and the "Edit history" it opens, rendered: a plain label without kept
// versions, else a button whose dialog lists the versions as plain text, changes marked.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { setupI18n } from '$lib/i18n';
import { MAX_REVISIONS } from '$lib/model/revisions';
import type { PostRevision, Reply, Thread } from '$lib/model/types';
import EditedMark from './EditedMark.svelte';

const CREATED = '2026-11-01T08:00:00.000Z';
const EDITED = '2026-11-05T08:00:00.000Z';

const thread = (body: string, revisions: PostRevision[] = []): Thread => ({
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 'ab12' },
	shortname: 'ab12',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'alice',
	createdAt: new Date(CREATED),
	updatedAt: new Date(EDITED),
	body: {
		title: 'New <i>title</i>',
		body,
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {},
		edited_at: EDITED,
		revisions
	}
});

const reply = (revisions: PostRevision[]): Reply => ({
	uuid: 'u2',
	ref: { subpath: '/c/pub/general/ab12', shortname: 'r1' },
	shortname: 'r1',
	thread: { subpath: '/c/pub/general', shortname: 'ab12' },
	owner: 'bob',
	createdAt: new Date(CREATED),
	updatedAt: new Date(EDITED),
	body: { body: 'now', quote_of: null, parent: null, deleted: false, edited_at: EDITED, revisions }
});

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;

function render(post: Thread | Reply): void {
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(EditedMark, { target, props: { post, edited: new Date(EDITED), dot: true } });
	flushSync();
}

async function openHistory(): Promise<HTMLElement> {
	target.querySelector('button')!.click();
	flushSync();
	await tick();
	const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
	expect(dialog).not.toBeNull();
	return dialog!;
}

beforeAll(() => setupI18n('en'));

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
	document.body.replaceChildren();
});

describe('EditedMark', () => {
	it('is a plain label when the post kept no versions', () => {
		render(thread('text'));
		expect(target.querySelector('button')).toBeNull();
		expect(target.textContent?.replace(/\s+/g, ' ').trim()).toBe('· edited');
	});

	it('is a named button that opens the history: plain text, newest first, changes marked', async () => {
		const html = '<img src=x onerror="alert(1)">';
		render(
			thread(`**bold**\n${html}\nkept`, [
				{ at: CREATED, title: 'Old <b>title</b>', body: '**bold**\nremoved line\nkept' }
			])
		);
		const button = target.querySelector('button')!;
		expect(button.getAttribute('aria-label')).toMatch(/^Edited .+\. Show the edit history$/);
		expect(button.getAttribute('aria-haspopup')).toBe('dialog');

		const dialog = await openHistory();
		expect(dialog.textContent).toContain('Edit history');
		const versions = [...dialog.querySelectorAll('ol > li')];
		expect(versions.map((v) => v.querySelector('h3')?.textContent?.trim().split(/\s+/)[0])).toEqual(
			['Current', 'Original']
		);
		// nothing of the texts is rendered as markup
		expect(dialog.querySelector('img, b, i, strong')).toBeNull();
		expect(dialog.textContent).toContain(html);
		expect(dialog.textContent).toContain('**bold**');
		// the current version marks the changed title and lines, in words too
		const current = versions[0];
		expect(
			[...current.querySelectorAll('del')].map((d) => d.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual(['− Removed: Old <b>title</b>', '− Removed: removed line']);
		expect(
			[...current.querySelectorAll('ins')].map((d) => d.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual(['+ Added: New <i>title</i>', `+ Added: ${html}`]);
		expect(versions[1].querySelector('ins, del')).toBeNull();
		expect(dialog.textContent).not.toContain('older ones are not');
	});

	it(`says older versions are not kept once ${MAX_REVISIONS} are`, async () => {
		const kept = Array.from({ length: MAX_REVISIONS }, (_, i) => ({
			at: `2026-11-0${(i % 4) + 1}T08:00:00.000Z`,
			body: `v${i}`
		}));
		render(reply(kept));
		const dialog = await openHistory();
		expect(dialog.querySelectorAll('ol > li')).toHaveLength(MAX_REVISIONS + 1);
		expect(dialog.textContent).toContain(
			`Only the ${MAX_REVISIONS} most recent earlier versions are kept; older ones are not.`
		);
	});
});
