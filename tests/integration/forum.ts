/* eslint-disable @typescript-eslint/no-explicit-any */
// The throwaway `ittest` forum every integration suite starts from.
import { initDmart, setToken } from '$lib/dmart/client';
import { ROLE_PERMISSIONS, buildRolePermissions, customRoleKeyOf } from '$lib/model/customRoles';
import { defaultSettings, starterCategories } from '$lib/model/defaults';
import { permissionAttrs, permissionDrift } from '$lib/model/permissions';
import type { Category, CustomRole, TierKey } from '$lib/model/types';
import { runInstall, type InstallInput } from '$lib/setup/installer';
import { DMART_URL, SPACE } from './env';
import { adminToken, api } from './http';

export { SPACE };

const cat = (key: string, tier: TierKey, order: number): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order,
	parent: null,
	post_types: ['discussion'],
	tier
});

export function ittestInput(): InstallInput {
	return {
		space: SPACE,
		settings: defaultSettings({ name: { en: 'IT', ar: 'IT' }, locale: 'en', preset: 'ocean' }),
		categories: [
			...starterCategories(),
			cat('lounge', 'mem', 10),
			cat('insiders', 'memstaff', 11),
			cat('team', 'staff', 12),
			cat('movable', 'pub', 13),
			cat('movable2', 'pub', 14),
			cat('movable3', 'pub', 15)
		]
	};
}

/** Point the client.ts singleton at `ittest` with `token`. */
export function useClient(token: string | null): void {
	initDmart({ dmartUrl: DMART_URL, space: SPACE }, () => {});
	setToken(token);
}

export async function dropSpace(space = SPACE): Promise<void> {
	// only ever a throwaway test space, never the dev forum
	if (!space.startsWith('ittest')) throw new Error(`refusing to drop space ${space}`);
	const a = api(await adminToken());
	// A missing space is the state we want.
	if ((await a.entry(`space/${space}/__root__/${space}`)).status === 'failed') return;
	const res = await a.request({
		request_type: 'delete',
		space_name: space,
		records: [{ resource_type: 'space', subpath: '/', shortname: space, attributes: {} }]
	});
	if (res.status !== 'success') throw new Error(`dropping ${space} failed: ${JSON.stringify(res)}`);
}

/** Delete `ittest` and install it again, as the dmart global admin. */
export async function freshForum(): Promise<void> {
	const admin = await adminToken();
	// management records outlive the space: an earlier run's custom roles would linger
	await dropAllCustomRoles();
	await dropSpace();
	useClient(admin);
	await runInstall(ittestInput(), () => {});
}

export function threadBody(title: string): Record<string, unknown> {
	// What a member's create sends: never pinned/locked (spec §8).
	return {
		title,
		body: `${title} body`,
		tags: [],
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	};
}

/** Create a record as `token`; resolves with the envelope (also on failure). */
export function mk(
	token: string,
	rt: string,
	subpath: string,
	shortname: string,
	attributes: Record<string, unknown>
): Promise<any> {
	return api(token).request({
		request_type: 'create',
		space_name: SPACE,
		records: [
			{ resource_type: rt, subpath, shortname, attributes: { is_active: true, ...attributes } }
		]
	});
}

export function content(schema: string, body: Record<string, unknown>): Record<string, unknown> {
	return { payload: { content_type: 'json', schema_shortname: schema, body } };
}

/**
 * A member's own update/patch, as the app sends it: no `schema_shortname`. dmart keeps the stored
 * schema, and a member's own-update grant refuses a payload that sends a thread schema.
 */
export function bodyOnly(body: Record<string, unknown>): Record<string, unknown> {
	return { payload: { content_type: 'json', body } };
}

/** Create a thread (a discussion unless `postType`); returns its shortname (throws on failure). */
export async function thread(
	token: string,
	tier: TierKey,
	category: string,
	title = 'T',
	postType = 'discussion'
): Promise<string> {
	const res = await mk(
		token,
		'content',
		`c/${tier}/${category}`,
		'auto',
		content(`thread_${postType}`, threadBody(title))
	);
	if (res.status !== 'success') throw new Error(`thread create failed: ${JSON.stringify(res)}`);
	return res.records[0].shortname;
}

/** Create a reply under a thread; returns its shortname (throws on failure). */
export async function reply(
	token: string,
	threadSubpath: string,
	text = 'R',
	parent?: string
): Promise<string> {
	const res = await mk(
		token,
		'content',
		threadSubpath,
		'auto',
		content('reply', {
			body: text,
			quote_of: null,
			...(parent === undefined ? {} : { parent }),
			deleted: false
		})
	);
	if (res.status !== 'success') throw new Error(`reply create failed: ${JSON.stringify(res)}`);
	return res.records[0].shortname;
}

export function reaction(
	token: string,
	user: string,
	postSubpath: string,
	kind = 'like'
): Promise<any> {
	return mk(token, 'reaction', postSubpath, `${user}_${kind}`, {
		payload: { content_type: 'json', body: { kind } }
	});
}

/** One record-level request as `token` (update/patch/delete/...). */
export function req(
	token: string,
	request_type: string,
	rt: string,
	subpath: string,
	shortname: string,
	attributes: Record<string, unknown> = {},
	space = SPACE
): Promise<any> {
	return api(token).request({
		request_type,
		space_name: space,
		records: [{ resource_type: rt, subpath, shortname, attributes }]
	});
}

/** The record-level failure inside dmart's 430 envelope, else the top-level error. */
export function failure(res: any): { code: number | undefined; message: string } {
	const f = res?.error?.info?.[0]?.failed?.[0];
	if (f) return { code: f.error_code, message: String(f.error) };
	return { code: res?.error?.code, message: String(res?.error?.message ?? '') };
}

/** Entries (search) under `subpath`, as `token` (anonymous when undefined). */
export async function list(
	token: string | undefined,
	subpath: string,
	exact = false
): Promise<any[]> {
	const res = await api(token).query({
		space_name: SPACE,
		subpath,
		exact_subpath: exact,
		retrieve_json_payload: true,
		limit: 1000
	});
	return recordsOrThrow(res, subpath);
}

/** Attachments under `subpath` (descendants included unless exact), as `token`. */
export async function attachments(
	token: string | undefined,
	subpath: string,
	exact = false
): Promise<any[]> {
	const res = await api(token).query({
		type: 'attachments',
		space_name: SPACE,
		subpath,
		exact_subpath: exact,
		limit: 1000
	});
	return recordsOrThrow(res, subpath);
}

/**
 * A listing that dmart answered. "Sees nothing" must mean an empty success, never a failed
 * query: a refused read that dmart answers with an error is asserted as a refusal instead.
 */
function recordsOrThrow(res: any, subpath: string): any[] {
	if (res?.status !== 'success') throw new Error(`query ${subpath} failed: ${JSON.stringify(res)}`);
	return Array.isArray(res.records) ? res.records : [];
}

const MGMT = 'management';

/** Every shortname in management's `/<folder>`, as the global admin (paged). */
async function managementNames(folder: 'roles' | 'permissions'): Promise<string[]> {
	const a = api(await adminToken());
	const out: string[] = [];
	const page = 500;
	for (let offset = 0; ; offset += page) {
		const res = await a.query({
			space_name: MGMT,
			subpath: `/${folder}`,
			exact_subpath: true,
			filter_types: [folder === 'roles' ? 'role' : 'permission'],
			limit: page,
			offset
		});
		const records = recordsOrThrow(res, `${MGMT}/${folder}`);
		out.push(...records.map((r) => String(r.shortname)));
		if (records.length < page) return out;
	}
}

/** Create the management record, or bring an existing one to `fix(existing)` (null: leave it). */
async function upsertManagement(
	rt: 'role' | 'permission',
	shortname: string,
	attributes: Record<string, unknown>,
	fix: (existing: Record<string, unknown>) => Record<string, unknown> | null
): Promise<void> {
	const admin = await adminToken();
	const folder = rt === 'role' ? 'roles' : 'permissions';
	const existing = await api(admin).entry(`${rt}/${MGMT}/${folder}/${shortname}`);
	const write = async (type: 'create' | 'update', attrs: Record<string, unknown>) => {
		const res = await req(admin, type, rt, folder, shortname, attrs, MGMT);
		if (res.status !== 'success')
			throw new Error(`${type} ${rt} ${shortname} failed: ${JSON.stringify(res.error)}`);
	};
	if (existing.status === 'failed') return write('create', { is_active: true, ...attributes });
	const attrs = fix(existing);
	if (attrs) await write('update', attrs);
}

/**
 * Writes the dmart records of a custom role in the test space as the global admin, as Apply
 * does (its permissions, then the role), and returns the role's name.
 */
export async function putCustomRole(
	role: Pick<CustomRole, 'key' | 'name' | 'powers'>
): Promise<string> {
	const { permissions, role: def } = buildRolePermissions(SPACE, role);
	for (const p of permissions)
		await upsertManagement('permission', p.shortname, permissionAttrs(p), (e) =>
			permissionDrift(p, e)
		);
	const attrs = {
		is_active: true,
		permissions: def.permissions,
		grantable_by: def.grantable_by,
		displayname: def.displayname,
		description: def.description
	};
	await upsertManagement('role', def.shortname, attrs, () => attrs);
	return def.shortname;
}

/**
 * Deletes every custom role (`<SPACE>_cr_<key>`) and custom permission
 * (`<SPACE>_crp_<key>_<power>`) of the test space, as the global admin.
 */
export async function dropAllCustomRoles(): Promise<void> {
	if (!SPACE.startsWith('ittest')) throw new Error(`refusing to drop the roles of ${SPACE}`);
	const admin = await adminToken();
	const permission = new RegExp(`^${SPACE}_crp_(r[a-z0-9]{8})_(${ROLE_PERMISSIONS.join('|')})$`);
	const drop = async (rt: 'role' | 'permission', folder: string, shortname: string) => {
		const res = await req(admin, 'delete', rt, folder, shortname, {}, MGMT);
		if (res.status !== 'success')
			throw new Error(`deleting ${rt} ${shortname} failed: ${JSON.stringify(res.error)}`);
	};
	for (const r of await managementNames('roles'))
		if (customRoleKeyOf(r, SPACE)) await drop('role', 'roles', r);
	for (const p of await managementNames('permissions'))
		if (permission.test(p)) await drop('permission', 'permissions', p);
}
