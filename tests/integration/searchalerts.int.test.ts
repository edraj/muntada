/* eslint-disable @typescript-eslint/no-explicit-any */
// Search alerts (round 3), against the live dmart and without the follow plugin: a member saves,
// lists and removes saved searches in their own folder, nobody else reads or writes there; the
// schemas take the saved search and the `follow_search` alert and refuse anything else; the
// plugin's matcher (plugins/montada/lib/searches.mjs) finds a new thread for a saved search
// exactly when the app's search finds it on dmart; and a forum from before it (old schemas, no
// marker) reads as "needs update", refuses a saved search, and gets it all from "Update forum".
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// no DOM here: the snippet is the text as is
vi.mock('$lib/markdown', async (original) => ({
	...(await original<typeof import('$lib/markdown')>()),
	excerpt: (s: string) => s
}));

import { searchPosts } from '$lib/forum/search';
import {
	forgetSearchAlerts,
	listSearchAlerts,
	probeSearchAlerts,
	removeSearchAlert,
	saveSearchAlert
} from '$lib/forum/searchAlerts';
import { listTopicFollows } from '$lib/forum/followTopics';
import { listFollowRecords } from '$lib/forum/follows';
import { SEARCH_ALERTS_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { followRecordSchema, notificationSchema } from '$lib/model/schemas';
import { SEARCH_ALERTS_MAX, SEARCH_ALERT_SLOTS } from '$lib/model/searchAlerts';
import { runInstall, updateInput } from '$lib/setup/installer';
import { searchMatches, searchRows, threadText } from '../../plugins/montada/lib/searches.mjs';
import { SPACE, content, freshForum, list, mk, req, threadBody, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let ann: U, bob: U;

async function user(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[ann, bob] = await Promise.all([user('itsaa'), user('itsab')]);
}, 180_000);

afterAll(() => useClient(null));

describe('saved searches', () => {
	it('a member saves, lists and removes them in their own folder; nobody else reads or writes there', async () => {
		useClient(bob.token);
		expect(await probeSearchAlerts()).toBe('ready');
		let saved = await listSearchAlerts(bob.shortname);
		await saveSearchAlert(bob.shortname, { query: 'Rice cooker', category: 'general' }, saved);
		saved = await listSearchAlerts(bob.shortname);
		// the same search in another order and case: nothing new
		await saveSearchAlert(bob.shortname, { query: 'COOKER rice', category: 'general' }, saved);
		await saveSearchAlert(bob.shortname, { query: 'إسطنبول', tag: 'travel' }, saved);
		saved = await listSearchAlerts(bob.shortname);
		expect(saved.map((a) => [a.query, a.category, a.tag]).sort()).toEqual([
			['Rice cooker', 'general', null],
			['إسطنبول', null, 'travel']
		]);
		// they pass for no other kind of follow
		expect(await listFollowRecords(bob.shortname)).toEqual([]);
		expect(await listTopicFollows(bob.shortname)).toEqual([]);

		// another member: nothing to read, nothing to write
		useClient(ann.token);
		expect(await listSearchAlerts(bob.shortname)).toEqual([]);
		const res = await mk(
			ann.token,
			'content',
			`follows/${bob.shortname}`,
			'fs_9',
			content('follow_record', {
				kind: 'search',
				query: 'spam',
				state: 'following',
				since: new Date().toISOString()
			})
		);
		expect(res.status).toBe('failed');
		await removeSearchAlert(bob.shortname, saved[0].key).catch(() => {});
		useClient(bob.token);
		expect(await listSearchAlerts(bob.shortname)).toHaveLength(2);

		for (const a of saved) await removeSearchAlert(bob.shortname, a.key);
		await removeSearchAlert(bob.shortname, saved[0].key); // gone already: fine
		expect(await listSearchAlerts(bob.shortname)).toEqual([]);
	});

	it(`the app keeps ${SEARCH_ALERTS_MAX} per member`, async () => {
		useClient(ann.token);
		for (let i = 0; i < SEARCH_ALERTS_MAX; i++)
			await saveSearchAlert(
				ann.shortname,
				{ query: `word${'x'.repeat(i)}` },
				await listSearchAlerts(ann.shortname)
			);
		const saved = await listSearchAlerts(ann.shortname);
		expect(saved).toHaveLength(SEARCH_ALERTS_MAX);
		expect(saved.map((a) => a.key).sort()).toEqual([...SEARCH_ALERT_SLOTS].sort());
		await expect(saveSearchAlert(ann.shortname, { query: 'one more' }, saved)).rejects.toThrow();
		// a slot freed is taken again
		await removeSearchAlert(ann.shortname, 'fs_3');
		await saveSearchAlert(
			ann.shortname,
			{ query: 'one more' },
			await listSearchAlerts(ann.shortname)
		);
		const again = await listSearchAlerts(ann.shortname);
		expect(again.find((a) => a.query === 'one more')?.key).toBe('fs_3');
		for (const a of again) await removeSearchAlert(ann.shortname, a.key);
	});

	it('records under other names are not listed (nor read by the plugin); a deleted account’s all go', async () => {
		const since = new Date().toISOString();
		const body = { kind: 'search', query: 'stray', state: 'following', since };
		for (const sn of ['fs_0', 'fs_10', 'fs_0123456789abcdef']) {
			const res = await mk(
				ann.token,
				'content',
				`follows/${ann.shortname}`,
				sn,
				content('follow_record', body)
			);
			expect(res.status, JSON.stringify(res.error)).toBe('success');
		}
		useClient(ann.token);
		expect((await listSearchAlerts(ann.shortname)).map((a) => a.key)).toEqual(['fs_0']);
		// "Delete my account" removes every one of them first
		await forgetSearchAlerts(ann.shortname);
		const left = await list(admin, `/follows/${ann.shortname}`, true);
		expect(left.filter((r) => r.attributes.payload?.body?.kind === 'search')).toEqual([]);
	});

	it('the schemas take the saved search and the follow_search alert, and refuse anything else', async () => {
		const since = new Date().toISOString();
		const save = (body: Record<string, unknown>, sn: string) =>
			mk(bob.token, 'content', `follows/${bob.shortname}`, sn, content('follow_record', body));
		const base = { kind: 'search', query: 'rice', state: 'following', since };
		const ok = await save({ ...base, category: 'general', tag: 'كتب' }, 'fs_ok');
		expect(ok.status, JSON.stringify(ok.error)).toBe('success');
		expect((await save({ ...base, query: '' }, 'fs_bad1')).status).toBe('failed');
		expect((await save({ ...base, query: 'x'.repeat(101) }, 'fs_bad2')).status).toBe('failed');
		expect((await save({ ...base, category: 'Not A Key' }, 'fs_bad3')).status).toBe('failed');
		expect((await save({ ...base, kind: 'saved_search' }, 'fs_bad4')).status).toBe('failed');
		await req(bob.token, 'delete', 'content', `follows/${bob.shortname}`, 'fs_ok', {});

		const alert = (body: Record<string, unknown>) =>
			mk(
				ann.token,
				'content',
				`notifications/${bob.shortname}`,
				'auto',
				content('notification', body)
			);
		const note = {
			kind: 'follow_search',
			actor: ann.shortname,
			target: { subpath: '/c/pub/general', shortname: 'x' },
			excerpt: 'A title',
			query: 'rice cooker',
			read: false
		};
		const sent = await alert(note);
		expect(sent.status, JSON.stringify(sent.error)).toBe('success');
		expect((await alert({ ...note, query: 'x'.repeat(101) })).status).toBe('failed');
	});
});

describe("the plugin's matcher and the app's search agree", () => {
	/** A thread in pub/general as ann; resolves with its shortname. */
	async function started(title: string, body: string, tags: string[] = []) {
		const res = await mk(
			ann.token,
			'content',
			'c/pub/general',
			'auto',
			content('thread_discussion', { ...threadBody(title), body, tags })
		);
		expect(res.status, JSON.stringify(res.error)).toBe('success');
		return res.records[0].shortname as string;
	}

	const THREADS = {
		ar: {
			title: 'إبراهيم يسأل عن المكتبات العامة',
			body: 'أين أجد **كتبًا** مجانيّة في المدينة؟',
			tags: ['قراءة']
		},
		en: {
			title: 'Café crème recipe for the weekend',
			body: 'Use a rice-cooker, then serve it with ٢٠٢٦ grains of salt.',
			tags: ['kitchen']
		}
	};
	// [the saved words, the thread, whether the alert (and the search) finds it]
	const CASES: [string, keyof typeof THREADS, boolean][] = [
		['ابراهيم', 'ar', true], // hamza on the alef
		['مكتبة', 'ar', true], // another form of the word (one light stem)
		['العامه', 'ar', true], // ة written ه
		['مجانية', 'ar', true], // without the shadda
		['قراءة', 'ar', true], // a tag
		['كتب', 'ar', true], // part of a word
		['ابراهيم المكتبات', 'ar', true],
		['حديقة', 'ar', false],
		['ابراهيم حديقة', 'ar', false], // every word, or nothing
		['CAFE', 'en', true],
		['crème', 'en', true],
		['rice cooker', 'en', true],
		['cook', 'en', true], // a word start
		['kitchen', 'en', true],
		['2026', 'en', true], // Arabic-Indic digits
		['recipe kettle', 'en', false],
		['zebra', 'en', false],
		['ابراهيم', 'en', false]
	];

	const names = new Map<keyof typeof THREADS, string>();
	beforeAll(async () => {
		for (const [k, t] of Object.entries(THREADS) as [keyof typeof THREADS, any][])
			names.set(k, await started(t.title, t.body, t.tags));
	}, 60_000);

	it.each(CASES)('%j in the %s thread: %s', async (words, thread, found) => {
		useClient(bob.token);
		const page = await searchPosts(words, { scopes: ['/c/pub/general'], limit: 50 });
		const hit = page.hits.some((h) => h.thread.shortname === names.get(thread));
		expect(hit, 'the app’s search').toBe(found);
		const [saved] = searchRows([
			{
				shortname: 'fs_0',
				subpath: `/follows/${bob.shortname}`,
				attributes: { payload: { body: { kind: 'search', state: 'following', query: words } } }
			}
		]);
		const t = THREADS[thread];
		expect(
			searchMatches(saved, { category: 'general', tags: t.tags }, threadText(t)),
			'the alert'
		).toBe(found);
	});
});

describe('a forum from before search alerts', () => {
	it('reads as "needs update" and refuses a saved search; Update forum brings it', async () => {
		const root = await adminToken();
		// what an older install left: round 2's follow and notification schemas, no marker
		const oldFollow: any = structuredClone(followRecordSchema);
		oldFollow.properties.kind.enum = ['thread', 'category', 'tag'];
		delete oldFollow.properties.query;
		delete oldFollow.properties.category;
		delete oldFollow.properties.tag;
		const oldNote: any = structuredClone(notificationSchema);
		oldNote.properties.kind.enum = oldNote.properties.kind.enum.filter(
			(k: string) => k !== 'follow_search'
		);
		delete oldNote.properties.query;
		for (const [name, body] of [
			['follow_record', oldFollow],
			['notification', oldNote]
		]) {
			const put = await req(root, 'update', 'schema', 'schema', name, {
				payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
			});
			expect(put.status, JSON.stringify(put)).toBe('success');
		}
		const del = await req(root, 'delete', 'content', 'settings', SEARCH_ALERTS_READY, {});
		expect(del.status, JSON.stringify(del)).toBe('success');

		useClient(ann.token);
		expect(await probeSearchAlerts()).toBe('needs_update');
		await expect(saveSearchAlert(ann.shortname, { query: 'rice' }, [])).rejects.toThrow();
		expect(await listSearchAlerts(ann.shortname)).toEqual([]);

		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(ann.token);
		expect(await probeSearchAlerts()).toBe('ready');
		await saveSearchAlert(ann.shortname, { query: 'rice' }, []);
		expect((await listSearchAlerts(ann.shortname)).map((a) => a.query)).toEqual(['rice']);
		const marker = await list(admin, '/settings', true);
		expect(marker.map((r: any) => r.shortname)).toContain(SEARCH_ALERTS_READY);
		const note = await api(root).entry(`schema/${SPACE}/schema/notification`);
		const nb = note.payload?.body ?? note.attributes?.payload?.body;
		expect(nb.properties.kind.enum).toContain('follow_search');
	}, 120_000);
});
