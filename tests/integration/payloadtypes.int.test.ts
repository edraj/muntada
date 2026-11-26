/* eslint-disable @typescript-eslint/no-explicit-any */
// What a member may store (model/payloadTypes.ts), against the live dmart: its grants carry
// `allowed_fields_values` on `payload.content_type`, posts JSON only and files only the kinds the
// app uploads. dmart judges an upload on the type it stores (the declared MIME first, else the
// file's extension), whatever the record's own payload claims. So a member's direct call can't
// store an HTML page, an SVG, a Markdown file or a Python script as an attachment of its own post,
// upload a post typed as a page, or turn its own picture into HTML by an update (all of which the
// grants from before the list let through); a custom role's Read and Moderate grants are held to
// the same list. Every app flow that stores something still passes: pictures, the attachments feature's
// files and voice notes, reactions, poll votes, RSVPs, own edits, avatars, a post in the approval
// queue and a scheduled post with their pictures. "Update forum" (the permissions step) and a
// custom role's Apply (applyOnServer, which the Update's custom roles step runs for each role)
// rewrite a stored grant from before the list, and then write nothing more.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { selfOps } from '$lib/dmart/client';
import { applyOnServer } from '$lib/forum/admin/roleServer';
import { markVoice, uploadFile } from '$lib/forum/files';
import { uploadMedia } from '$lib/forum/media';
import { setOwnAvatar } from '$lib/forum/profiles';
import { buildRolePermissions } from '$lib/model/customRoles';
import { threadSchemaName } from '$lib/model/names';
import { MEMBER_PAYLOAD_TYPES } from '$lib/model/payloadTypes';
import { buildPermissions, permissionDrift, rolesForForumRole, same } from '$lib/model/permissions';
import type { Category, CustomRole, PostRef } from '$lib/model/types';
import { installSteps, runInstall, updateInput } from '$lib/setup/installer';
import { DMART_URL } from './env';
import {
	SPACE,
	attachments,
	bodyOnly,
	content,
	dropAllCustomRoles,
	dropSpace,
	failure,
	ittestInput,
	mk,
	putCustomRole,
	reaction,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 60_000 });

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
const MGMT = 'management';
const FILES = [...MEMBER_PAYLOAD_TYPES];

const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(64).fill(0)]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(64).fill(0)]);
const HTML = '<!doctype html><html><body><script>alert(document.domain)</script></body></html>';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
const MD = '# Notes\n\n<script>alert(1)</script>\n';

let admin: string;
let m: U;
let holder: U;
let post: PostRef;
let at: string;
const ROLE: CustomRole = {
	key: 'rpaytypes',
	name: { en: 'Keepers', ar: 'Keepers' },
	description: {},
	powers: { vault: 'moderate', den: 'read' },
	applied: null
};

const cat = (key: string, order: number): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order,
	parent: null,
	post_types: ['discussion'],
	tier: 'priv'
});

const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
/** An authorization refusal (never e.g. a schema or folder-policy error). */
const refused = (res: any) => {
	expect(res.status, 'expected a refusal').toBe('failed');
	const f = failure(res);
	expect(
		[401, 220].includes(f.code as number) || /not allowed|no \w+ access/i.test(f.message),
		`expected an authorization refusal, got ${JSON.stringify(f)}`
	).toBe(true);
};

/** A multipart upload by a direct call, as `token`: any name, MIME and record attributes. */
async function rawUpload(
	token: string,
	subpath: string,
	shortname: string,
	body: BlobPart,
	name: string,
	type: string,
	attributes: Record<string, unknown> = {},
	resourceType = 'media'
): Promise<any> {
	const fd = new FormData();
	fd.append('space_name', SPACE);
	fd.append(
		'request_record',
		new Blob(
			[
				JSON.stringify({
					resource_type: resourceType,
					subpath,
					shortname,
					attributes: { is_active: true, ...attributes }
				})
			],
			{ type: 'application/json' }
		),
		'record.json'
	);
	fd.append('payload_file', new Blob([body], type ? { type } : {}), name);
	const res = await fetch(`${DMART_URL}/managed/resource_with_payload`, {
		method: 'POST',
		headers: { authorization: `Bearer ${token}` },
		body: fd
	});
	return res.json();
}

/** The stored attachments of the post at `subpath` (exact), by shortname, as the global admin. */
async function stored(subpath: string): Promise<Map<string, any>> {
	const recs = await attachments(admin, `/${subpath}`, true);
	return new Map(recs.map((r) => [r.shortname, r]));
}
const typeOf = async (subpath: string, shortname: string) =>
	(await stored(subpath)).get(shortname)?.attributes?.payload?.content_type;
const shortnameOf = (url: string) => url.split('#')[0].split('/').pop()!.split('.')[0];
const refOf = (subpath: string): PostRef => {
	const parts = subpath.split('/');
	return { subpath: '/' + parts.slice(0, -1).join('/'), shortname: parts.at(-1)! };
};

/** The hostile uploads: name, declared MIME ('' sends none: dmart goes by the extension). */
const HOSTILE: [string, string, string][] = [
	['page.html', 'text/html', HTML],
	['page.htm', '', HTML],
	['pic.svg', 'image/svg+xml', SVG],
	['pic.svg', '', SVG],
	['notes.md', 'text/markdown', MD],
	['notes.md', '', MD],
	// a page named as a picture is stored by its declared type
	['photo.png', 'text/html', HTML],
	// dmart's `python` type (a `.js` is stored as an opaque `binary` file: attachments.int.test.ts)
	['script.py', 'text/x-python', 'print(1)\n'],
	['script.py', '', 'print(1)\n']
];

/** Every hostile upload to the post at `subpath` as `token` is refused and stores nothing. */
async function hostileRefused(token: string, subpath: string): Promise<void> {
	let i = 0;
	for (const [name, type, body] of HOSTILE) {
		const sn = `hostile_${i++}`;
		refused(await rawUpload(token, subpath, sn, body, name, type));
		expect((await stored(subpath)).has(sn), `${name} (${type}) was stored`).toBe(false);
	}
	// the record's own payload claiming a picture changes nothing: the stored type is judged
	refused(
		await rawUpload(token, subpath, 'hostile_claim', HTML, 'page.html', 'text/html', {
			payload: { content_type: 'image_png' }
		})
	);
	expect((await stored(subpath)).has('hostile_claim')).toBe(false);
	// the control: the same call with a picture is stored
	ok(await rawUpload(token, subpath, 'control_png', PNG, 'image.png', 'image/png'));
	expect(await typeOf(subpath, 'control_png')).toBe('image_png');
}

beforeAll(async () => {
	admin = await adminToken();
	await dropAllCustomRoles();
	await dropSpace();
	useClient(admin);
	const input = ittestInput();
	await runInstall(
		{ ...input, categories: [...input.categories, cat('vault', 20), cat('den', 21)] },
		() => {}
	);
	[m, holder] = await Promise.all([registerUser('itpay'), registerUser('itpayh')]);
	await grantRoles(m.shortname, MEMBER);
	const main = await putCustomRole(ROLE);
	await grantRoles(holder.shortname, [...MEMBER, main]);
	const t = await thread(m.token, 'pub', 'general', 'types');
	post = { subpath: '/c/pub/general', shortname: t };
	at = `c/pub/general/${t}`;
}, 180_000);

afterAll(async () => {
	for (const u of [m, holder])
		if (u) ok(await req(admin, 'delete', 'user', 'users', u.shortname, {}, MGMT));
	await dropAllCustomRoles();
}, 60_000);

describe("a member's direct call", () => {
	it('cannot store an HTML page, an SVG or a Markdown file as an attachment of its own post', async () => {
		await hostileRefused(m.token, at);
		// nor a post uploaded as a file (dmart takes a JSON file as the body, typed by its MIME)
		const asFile = (type: string) =>
			rawUpload(
				m.token,
				'c/pub/general',
				'auto',
				JSON.stringify(threadBody('as a file')),
				'post.json',
				type,
				{ payload: { schema_shortname: 'thread_discussion' } },
				'content'
			);
		refused(await asFile('text/html'));
		refused(await asFile('text/markdown'));
		const control = await asFile('application/json');
		ok(control);
		expect(
			(await api(admin).entry(`content/${SPACE}/c/pub/general/${control.records[0].shortname}`))
				.payload.content_type
		).toBe('json');
		// nor through /managed/request: a JSON attachment or a post whose payload is a page
		refused(
			await mk(m.token, 'json', at, 'hostile_json', {
				payload: { content_type: 'html', body: HTML }
			})
		);
		ok(
			await mk(m.token, 'json', at, 'control_json', {
				payload: { content_type: 'json', body: { x: 1 } }
			})
		);
		refused(
			await mk(m.token, 'content', 'c/pub/general', 'hostile_post', {
				payload: { content_type: 'markdown', schema_shortname: 'thread_discussion', body: MD }
			})
		);
		expect((await api(admin).entry(`content/${SPACE}/c/pub/general/hostile_post`)).status).toBe(
			'failed'
		);
	});

	it('cannot turn its own picture, or its own file, into HTML by an update', async () => {
		useClient(m.token);
		const pic = await uploadMedia(post, new File([PNG], 'me.png', { type: 'image/png' }));
		const file = shortnameOf(
			await uploadFile(post, new File(['plain words\n'], 'notes.txt', { type: 'text/plain' }))
		);
		for (const [sn, was, ext] of [
			[pic.shortname, 'image_png', 'png'],
			[file, 'text', 'txt']
		]) {
			refused(
				await req(m.token, 'update', 'media', at, sn, {
					is_active: true,
					payload: { content_type: 'html', body: `${sn}.html` }
				})
			);
			refused(
				await req(m.token, 'update', 'media', at, sn, {
					is_active: true,
					payload: { content_type: 'image_svg', body: `${sn}.svg` }
				})
			);
			// a re-upload over it as a page
			refused(await rawUpload(m.token, at, sn, HTML, 'page.html', 'text/html'));
			expect(await typeOf(at, sn)).toBe(was);
			// the control: an update of the same attachment that leaves its payload alone is the
			// member's to make
			ok(
				await req(m.token, 'update', 'media', at, sn, {
					is_active: true,
					displayname: { en: `${ext} file` }
				})
			);
			expect(await typeOf(at, sn)).toBe(was);
		}
		// its own thread can't become a page either
		refused(
			await req(m.token, 'update', 'content', 'c/pub/general', post.shortname, {
				payload: { content_type: 'html', body: HTML }
			})
		);
		expect(
			(await api(admin).entry(`content/${SPACE}/c/pub/general/${post.shortname}`)).payload
				.content_type
		).toBe('json');
	});
});

describe("the app's own flows", () => {
	it('a picture on a post, a PDF, a DOCX, a text file and a voice note, each stored as its type', async () => {
		useClient(m.token);
		const pic = await uploadMedia(post, new File([PNG], 'shot.png', { type: 'image/png' }));
		expect(await typeOf(at, pic.shortname)).toBe('image_png');
		const files: [File, string][] = [
			[new File(['%PDF-1.4\n%%EOF\n'], 'Report.pdf'), 'pdf'],
			[new File([ZIP], 'Letter.docx'), 'binary'],
			[new File(['hello\nمرحبا\n'], 'notes.txt'), 'text'],
			[markVoice(new File([WEBM], 'voice-note.webm')), 'video']
		];
		for (const [f, type] of files) {
			const sn = shortnameOf(await uploadFile(post, f));
			expect(await typeOf(at, sn), f.name).toBe(type);
			expect(FILES).toContain(type);
		}
	});

	it('a reaction, a poll vote, an RSVP and an own thread edit', async () => {
		ok(await reaction(m.token, m.shortname, at));
		ok(
			await mk(m.token, 'json', at, `vote_${m.shortname}`, {
				payload: { content_type: 'json', body: { options: ['a'] } }
			})
		);
		ok(
			await mk(m.token, 'json', at, 'rsvp_paytypes1', {
				payload: { content_type: 'json', body: { rsvp: 'going' } }
			})
		);
		ok(
			await req(
				m.token,
				'update',
				'content',
				'c/pub/general',
				post.shortname,
				bodyOnly({ ...threadBody('types, edited') })
			)
		);
		expect(
			(await api(admin).entry(`content/${SPACE}/c/pub/general/${post.shortname}`)).payload.body
				.title
		).toBe('types, edited');
	});

	it('an avatar (also replaced in place); an SVG one is refused', async () => {
		ok(
			await mk(m.token, 'content', `profiles/${m.shortname}`, 'profile', {
				payload: {
					content_type: 'json',
					schema_shortname: 'profile',
					body: { displayname: m.shortname, bio: '', locale: null }
				}
			})
		);
		useClient(m.token);
		const prof = `profiles/${m.shortname}/profile`;
		await setOwnAvatar(m.shortname, new File([PNG], 'me.png', { type: 'image/png' }));
		await setOwnAvatar(m.shortname, new File([PNG], 'me2.png', { type: 'image/png' }));
		expect(await typeOf(prof, 'avatar')).toBe('image_png');
		await expect(
			setOwnAvatar(m.shortname, new File([SVG], 'me.svg', { type: 'image/svg+xml' }))
		).rejects.toThrow();
		expect(await typeOf(prof, 'avatar')).toBe('image_png');
	});

	it('a post in the approval queue, with its picture (and nothing hostile)', async () => {
		const res = await mk(
			m.token,
			'content',
			`pending/${m.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('waits'))
		);
		ok(res);
		const sub = `pending/${m.shortname}/general/${res.records[0].shortname}`;
		useClient(m.token);
		const pic = await uploadMedia(refOf(sub), new File([PNG], 'p.png', { type: 'image/png' }));
		expect(await typeOf(sub, pic.shortname)).toBe('image_png');
		await hostileRefused(m.token, sub);
	});

	it('a scheduled post with its picture (and nothing hostile)', async () => {
		const res = await mk(
			m.token,
			'content',
			`scheduled/${m.shortname}/general`,
			'auto',
			content('thread_discussion', {
				...threadBody('later'),
				publish_at: Date.now() + 7 * 24 * 3600_000
			})
		);
		ok(res);
		const sub = `scheduled/${m.shortname}/general/${res.records[0].shortname}`;
		useClient(m.token);
		const pic = await uploadMedia(refOf(sub), new File([PNG], 's.png', { type: 'image/png' }));
		expect(await typeOf(sub, pic.shortname)).toBe('image_png');
		await hostileRefused(m.token, sub);
	});
});

describe('a custom role', () => {
	it('Read (its interact grant) is held to the list in a private category', async () => {
		const t = await thread(admin, 'priv', 'den', 'den');
		const sub = `c/priv/den/${t}`;
		ok(await reaction(holder.token, holder.shortname, sub));
		useClient(holder.token);
		const pic = await uploadMedia(refOf(sub), new File([PNG], 'h.png', { type: 'image/png' }));
		expect(await typeOf(sub, pic.shortname)).toBe('image_png');
		const pdf = shortnameOf(await uploadFile(refOf(sub), new File(['%PDF-1.4\n%%EOF\n'], 'a.pdf')));
		expect(await typeOf(sub, pdf)).toBe('pdf');
		await hostileRefused(holder.token, sub);
		// a plain member, without the role, stores nothing there at all
		refused(await rawUpload(m.token, sub, 'outsider', PNG, 'image.png', 'image/png'));
	});

	it("Moderate (its mod grant) can't turn someone's picture into HTML, nor upload a page", async () => {
		const t = await thread(admin, 'priv', 'vault', 'vault');
		const sub = `c/priv/vault/${t}`;
		useClient(admin);
		const theirs = await uploadMedia(refOf(sub), new File([PNG], 'a.png', { type: 'image/png' }));
		refused(
			await req(holder.token, 'update', 'media', sub, theirs.shortname, {
				is_active: true,
				payload: { content_type: 'html', body: `${theirs.shortname}.html` }
			})
		);
		refused(await rawUpload(holder.token, sub, theirs.shortname, HTML, 'page.html', 'text/html'));
		expect(await typeOf(sub, theirs.shortname)).toBe('image_png');
		await hostileRefused(holder.token, sub);
		// the control: an update of that picture leaving its payload alone is the moderator's to make
		ok(
			await req(holder.token, 'update', 'media', sub, theirs.shortname, {
				is_active: true,
				displayname: { en: 'moderated' }
			})
		);
		expect(await typeOf(sub, theirs.shortname)).toBe('image_png');
		// the moderator's own edit of the thread, as JSON, still passes
		ok(
			await req(
				holder.token,
				'update',
				'content',
				'c/priv/vault',
				t,
				bodyOnly(threadBody('moved on'))
			)
		);
	});
});

describe('Update forum converges a grant from before the list', () => {
	/** The stored permission without `payload.content_type` in its value limits (as before). */
	async function stripList(name: string): Promise<void> {
		const e = await api(admin).entry(`permission/${MGMT}/permissions/${name}`);
		const allowed = { ...(e.allowed_fields_values ?? {}) };
		delete allowed['payload.content_type'];
		ok(
			await req(
				admin,
				'update',
				'permission',
				'permissions',
				name,
				{
					is_active: true,
					subpaths: e.subpaths,
					resource_types: e.resource_types,
					actions: e.actions,
					conditions: e.conditions ?? [],
					restricted_fields: e.restricted_fields ?? [],
					filter_fields_values: e.filter_fields_values ?? '',
					allowed_fields_values: allowed
				},
				MGMT
			)
		);
		const back = await api(admin).entry(`permission/${MGMT}/permissions/${name}`);
		expect(back.allowed_fields_values?.['payload.content_type']).toBeUndefined();
	}
	const storedPermission = (name: string) =>
		api(admin).entry(`permission/${MGMT}/permissions/${name}`);

	it("the permissions step rewrites the members' grants, then writes nothing", async () => {
		useClient(admin);
		const input = await updateInput(SPACE);
		const threadSchemas = input.settings.post_types.map((pt) => threadSchemaName(pt.key));
		const built = buildPermissions(SPACE, { threadSchemas });
		const named = (names: string[]) => names.map((n) => `${SPACE}_${n}`);
		const kinds = (want: string[]) =>
			built
				.filter((p) => same(p.allowed_fields_values?.['payload.content_type'], want))
				.map((p) => p.shortname);
		// the grants this list came to: files of the app's kinds, and posts as JSON only
		expect(kinds(FILES).sort()).toEqual(
			named([
				'member_interact',
				'member_own',
				'member_pending',
				'member_profile',
				'member_scheduled'
			]).sort()
		);
		expect(kinds(['json'])).toEqual(expect.arrayContaining(named(['member_post', 'member_reply'])));
		const limited = built.filter((p) =>
			named([
				'member_interact',
				'member_own',
				'member_pending',
				'member_profile',
				'member_scheduled',
				'member_post',
				'member_reply'
			]).includes(p.shortname)
		);
		for (const p of limited) await stripList(p.shortname);
		// with the old grant, the page is stored: the grant is what refuses it
		ok(await rawUpload(m.token, at, 'old_grant', HTML, 'page.html', 'text/html'));
		expect(await typeOf(at, 'old_grant')).toBe('html');
		const oldUpdate = await req(m.token, 'update', 'media', at, 'control_png', {
			is_active: true,
			payload: { content_type: 'html', body: 'control_png.html' }
		});
		// so is an update turning its own picture into a page
		ok(oldUpdate);
		expect(await typeOf(at, 'control_png')).toBe('html');
		// and a post typed as a page
		const oldPost = await rawUpload(
			m.token,
			'c/pub/general',
			'auto',
			JSON.stringify(threadBody('a page')),
			'post.json',
			'text/html',
			{ payload: { schema_shortname: 'thread_discussion' } },
			'content'
		);
		ok(oldPost);
		expect(
			(await api(admin).entry(`content/${SPACE}/c/pub/general/${oldPost.records[0].shortname}`))
				.payload.content_type
		).toBe('html');

		const step = installSteps(input).find((s) => s.id === 'permissions')!;
		expect(await step.run()).toBe('updated');
		for (const p of built) {
			const e = await storedPermission(p.shortname);
			expect(permissionDrift(p, e), p.shortname).toBeNull();
		}
		expect((await storedPermission(`${SPACE}_member_interact`)).allowed_fields_values).toEqual({
			'payload.content_type': FILES
		});
		// a second run finds nothing to write
		expect(
			await installSteps(await updateInput(SPACE))
				.find((s) => s.id === 'permissions')!
				.run()
		).toBe('exists');
		refused(await rawUpload(m.token, at, 'new_grant', HTML, 'page.html', 'text/html'));
		ok(await rawUpload(m.token, at, 'new_grant_png', PNG, 'image.png', 'image/png'));
		refused(
			await req(m.token, 'update', 'media', at, 'new_grant_png', {
				is_active: true,
				payload: { content_type: 'html', body: 'new_grant_png.html' }
			})
		);
		expect(await typeOf(at, 'new_grant_png')).toBe('image_png');
	});

	it("a custom role's Apply rewrites its grants, then writes nothing", async () => {
		const { permissions } = buildRolePermissions(SPACE, ROLE);
		const limited = permissions.filter((p) => p.allowed_fields_values?.['payload.content_type']);
		// this role's (Read and Moderate only: no category where it only replies or starts)
		expect(limited.map((p) => p.shortname.split('_').pop()).sort()).toEqual(['interact', 'mod']);
		for (const p of limited)
			expect(p.allowed_fields_values).toEqual({ 'payload.content_type': FILES });
		for (const p of limited) await stripList(p.shortname);
		const t = await thread(admin, 'priv', 'den', 'den again');
		const sub = `c/priv/den/${t}`;
		ok(await rawUpload(holder.token, sub, 'old_grant', SVG, 'pic.svg', 'image/svg+xml'));

		useClient(admin);
		const writes: string[] = [];
		const counting = {
			...selfOps,
			create: async (...a: Parameters<typeof selfOps.create>) => {
				writes.push(`create ${a[2]}`);
				return selfOps.create(...a);
			},
			update: async (...a: Parameters<typeof selfOps.update>) => {
				writes.push(`update ${a[2]}`);
				return selfOps.update(...a);
			}
		};
		await applyOnServer(counting, SPACE, ROLE);
		expect(writes.sort()).toEqual(limited.map((p) => `update ${p.shortname}`).sort());
		for (const p of permissions)
			expect(permissionDrift(p, await storedPermission(p.shortname)), p.shortname).toBeNull();
		writes.length = 0;
		await applyOnServer(counting, SPACE, ROLE);
		expect(writes).toEqual([]);
		refused(await rawUpload(holder.token, sub, 'new_grant', SVG, 'pic.svg', 'image/svg+xml'));
		ok(await rawUpload(holder.token, sub, 'new_grant_png', PNG, 'image.png', 'image/png'));
	});
});
