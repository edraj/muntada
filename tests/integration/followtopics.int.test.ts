/* eslint-disable @typescript-eslint/no-explicit-any */
// Following a category or a tag (round 2), against the live dmart and without the follow plugin:
// a member follows and unfollows in their own folder, nobody else reads or writes there; the
// schemas take the new follow kinds and the `follow_thread` notification and refuse anything
// else; the Following list adds the threads started in followed categories and with followed
// tags since the follow (the member's mutes apply, unreadable tiers stay out, the tag search
// matches the thread's tag list); and a forum from before it (old schemas, no marker) reads as
// "needs update", refuses a category follow, keeps its Following list, and gets it all from
// "Update forum".
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listFollowRecords } from '$lib/forum/follows';
import {
	followTopic,
	listTopicFollows,
	probeFollowTopics,
	unfollowTopic
} from '$lib/forum/followTopics';
import { followingPage } from '$lib/forum/lists';
import { followTopicKey } from '$lib/model/followTopics';
import { FOLLOW_TOPICS_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { followRecordSchema, notificationSchema } from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	freshForum,
	ittestInput,
	list,
	mk,
	req,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let ann: U, bob: U, troll: U, mod: U;
const SCOPES = ['/c/pub', '/c/mem'];
const CATS = new Map(ittestInput().categories.map((c) => [c.key, c]));
const categoryOf = (k: string) => CATS.get(k);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function user(prefix: string, role: 'member' | 'moderator' = 'member'): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

/** A thread with tags as `u`; resolves with its shortname. */
async function started(u: U, tier: string, cat: string, title: string, tags: string[] = []) {
	const res = await mk(
		u.token,
		'content',
		`c/${tier}/${cat}`,
		'auto',
		content('thread_discussion', { ...threadBody(title), tags })
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
	return res.records[0].shortname as string;
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[ann, bob, troll] = await Promise.all([user('itfta'), user('itftb'), user('itftt')]);
	mod = await user('itftm', 'moderator');
}, 180_000);

afterAll(() => useClient(null));

describe('following a category or a tag', () => {
	it('a member follows and unfollows in their own folder; nobody else reads or writes there', async () => {
		useClient(bob.token);
		expect(await probeFollowTopics()).toBe('ready');
		await followTopic(bob.shortname, 'category', 'general');
		await followTopic(bob.shortname, 'tag', 'road-trips');
		await followTopic(bob.shortname, 'tag', 'road-trips'); // again: nothing changes
		const follows = await listTopicFollows(bob.shortname);
		expect(follows.map((f) => [f.kind, f.target]).sort()).toEqual([
			['category', 'general'],
			['tag', 'road-trips']
		]);
		// they never pass for thread follows
		expect(await listFollowRecords(bob.shortname)).toEqual([]);

		await unfollowTopic(bob.shortname, 'tag', 'road-trips');
		await unfollowTopic(bob.shortname, 'tag', 'road-trips'); // not there: fine
		expect((await listTopicFollows(bob.shortname)).map((f) => f.target)).toEqual(['general']);

		// another member: nothing to read, nothing to write
		useClient(ann.token);
		expect(await listTopicFollows(bob.shortname)).toEqual([]);
		const res = await mk(
			ann.token,
			'content',
			`follows/${bob.shortname}`,
			followTopicKey('tag', 'spam'),
			content('follow_record', {
				kind: 'tag',
				target: 'spam',
				state: 'following',
				since: new Date().toISOString()
			})
		);
		expect(res.status).toBe('failed');
		// a delete there is refused (or finds nothing): bob still follows
		await unfollowTopic(bob.shortname, 'category', 'general').catch(() => {});
		useClient(bob.token);
		expect((await listTopicFollows(bob.shortname)).map((f) => f.target)).toEqual(['general']);
		await unfollowTopic(bob.shortname, 'category', 'general');
	});

	it('the schemas take the new kinds and the follow_thread alert, and refuse anything else', async () => {
		const follow = (body: Record<string, unknown>, sn: string) =>
			mk(bob.token, 'content', `follows/${bob.shortname}`, sn, content('follow_record', body));
		const since = new Date().toISOString();
		expect(
			(await follow({ kind: 'forum', target: 'x', state: 'following', since }, 'fx_bad1')).status
		).toBe('failed');
		expect(
			(await follow({ kind: 'tag', target: '', state: 'following', since }, 'fx_bad2')).status
		).toBe('failed');
		expect((await follow({ kind: 'tag', target: 'ok', since }, 'fx_bad3')).status).toBe('failed');

		const alert = (body: Record<string, unknown>) =>
			mk(
				ann.token,
				'content',
				`notifications/${bob.shortname}`,
				'auto',
				content('notification', body)
			);
		const base = {
			kind: 'follow_thread',
			actor: ann.shortname,
			target: { subpath: '/c/pub/general', shortname: 'x' },
			excerpt: '',
			read: false
		};
		const ok = await alert({ ...base, via: 'tag' });
		expect(ok.status, JSON.stringify(ok.error)).toBe('success');
		expect((await alert({ ...base, via: 'forum' })).status).toBe('failed');
		expect((await alert({ ...base, kind: 'new_thread' })).status).toBe('failed');
	});

	it('Following adds the threads started in followed categories and with followed tags since', async () => {
		const before = await started(ann, 'pub', 'general', 'Before the follow');
		const taggedBefore = await started(ann, 'pub', 'movable', 'Tagged before', ['road-trips']);
		await sleep(1500);
		useClient(bob.token);
		await followTopic(bob.shortname, 'category', 'general');
		await followTopic(bob.shortname, 'tag', 'road-trips');
		await followTopic(bob.shortname, 'tag', 'hikes'); // two tags: one search for both
		await followTopic(bob.shortname, 'category', 'team'); // staff: bob can't read it
		await sleep(1500);
		const fresh = await started(ann, 'pub', 'general', 'After the follow');
		const tagged = await started(ann, 'pub', 'movable', 'Tagged after', ['x-other', 'road-trips']);
		const other = await started(ann, 'pub', 'movable', 'Other tag', ['x-other']);
		const hiked = await started(ann, 'pub', 'movable2', 'Second tag only', ['hikes']);
		const ignored = await started(troll, 'pub', 'general', 'From someone bob ignores');
		const staff = await started(mod, 'staff', 'team', 'Staff only');

		const topics = await listTopicFollows(bob.shortname);
		const names = async (mutes?: any) =>
			(await followingPage(bob.shortname, SCOPES, { topics, categoryOf, mutes })).map(
				(i) => i.thread.shortname
			);
		const all = await names();
		expect(all).toEqual(expect.arrayContaining([fresh, tagged, hiked, ignored]));
		for (const no of [before, taggedBefore, other, staff]) expect(all).not.toContain(no);
		// the member's mutes apply
		const muted = await names({ members: [troll.shortname], categories: [] });
		expect(muted).toContain(fresh);
		expect(muted).not.toContain(ignored);
		const noGeneral = await names({
			members: [],
			categories: [{ tier: 'pub', key: 'general' }]
		});
		expect(noGeneral.sort()).toEqual([tagged, hiked].sort());
		// without the follows (an older caller): as before
		expect(await followingPage(bob.shortname, SCOPES)).toEqual([]);
	});

	it('a forum from before it: "needs update", no category follow, Following as before; Update forum brings it', async () => {
		const root = await adminToken();
		// what an older install left: the old follow and notification schemas, no marker
		const oldFollow: any = structuredClone(followRecordSchema);
		delete oldFollow.properties.kind;
		delete oldFollow.properties.target;
		oldFollow.required = ['thread_subpath', 'state', 'since'];
		const oldNote: any = structuredClone(notificationSchema);
		oldNote.properties.kind.enum = oldNote.properties.kind.enum.filter(
			(k: string) => k !== 'follow_thread'
		);
		delete oldNote.properties.via;
		for (const [name, body] of [
			['follow_record', oldFollow],
			['notification', oldNote]
		]) {
			const put = await req(root, 'update', 'schema', 'schema', name, {
				payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
			});
			expect(put.status, JSON.stringify(put)).toBe('success');
		}
		const del = await req(root, 'delete', 'content', 'settings', FOLLOW_TOPICS_READY, {});
		expect(del.status, JSON.stringify(del)).toBe('success');

		useClient(ann.token);
		expect(await probeFollowTopics()).toBe('needs_update');
		await expect(followTopic(ann.shortname, 'category', 'general')).rejects.toThrow();
		expect(await listTopicFollows(ann.shortname)).toEqual([]);
		// Following reads as before
		await expect(followingPage(ann.shortname, SCOPES, { topics: [], categoryOf })).resolves.toEqual(
			expect.any(Array)
		);

		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(ann.token);
		expect(await probeFollowTopics()).toBe('ready');
		await followTopic(ann.shortname, 'category', 'general');
		expect((await listTopicFollows(ann.shortname)).map((f) => f.target)).toEqual(['general']);
		const marker = await list(admin, '/settings', true);
		expect(marker.map((r: any) => r.shortname)).toContain(FOLLOW_TOPICS_READY);
		// the bot's alert kind is back
		const note = await api(root).entry(`schema/${SPACE}/schema/notification`);
		const nb = note.payload?.body ?? note.attributes?.payload?.body;
		expect(nb.properties.kind.enum).toContain('follow_thread');
	});
});
