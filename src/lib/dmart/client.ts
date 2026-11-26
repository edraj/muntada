import axios, { type AxiosHeaders, type AxiosInstance } from 'axios';
import { Dmart, DmartScope } from '@edraj/tsdmart';
import type { ResponseEntry, ResponseRecord } from '@edraj/tsdmart';
import type { AppConfig } from '$lib/config';
import type { PostRef } from '$lib/model/types';

export type { ResponseEntry, ResponseRecord };

export class DmartError extends Error {
	code: number;
	type: string;
	status: number | null;
	constructor(message: string, code = 0, type = 'unknown', status: number | null = null) {
		super(message);
		this.name = 'DmartError';
		this.code = code;
		this.type = type;
		this.status = status;
	}
}

export type Q = {
	type?: 'search' | 'counters' | 'aggregation' | 'attachments' | 'attachments_aggregation';
	subpath: string;
	search?: string;
	filter_types?: string[];
	filter_schema_names?: string[];
	filter_shortnames?: string[];
	exact_subpath?: boolean;
	sort_by?: string;
	sort_type?: 'ascending' | 'descending';
	limit?: number;
	offset?: number;
	retrieve_json_payload?: boolean;
	retrieve_attachments?: boolean;
	retrieve_total?: boolean;
	from_date?: string;
	to_date?: string;
	aggregation_data?: object;
	/** A jq program dmart runs over each record (needs `jq` on the server); the rows come back trimmed. */
	jq_filter?: string;
	/**
	 * Joins (dmart's `join`): each record gets the sub-query's matches under
	 * `attributes.join.<alias>`; an `inner` join keeps only the records with one. A sub-query runs
	 * in the same space unless it names another.
	 */
	join?: QueryJoin[];
};

/** One of a query's joins: `join_on` pairs `left:right` paths, comma-separated. */
export type QueryJoin = {
	join_on: string;
	alias: string;
	type?: 'left' | 'inner' | 'right' | 'outer';
	query: Q & { space_name?: string };
};

type Opts = { space?: string };
/**
 * `force`: staff writes only. When dmart refuses the write because another user holds a lock
 * on the entry (LOCKED_ENTRY), release that lock (needs the `unlock` action) and retry once.
 * Any other error is thrown as is. Never sent to dmart.
 */
export type WriteOpts = Opts & { force?: boolean };

let cfg: AppConfig | null = null;
let http: AxiosInstance | null = null;
let unauthorizedCb: () => void = () => {};
let token: string | null = null;
let unauthorizedFired = false;
let generation = 0;

/** An `Authorization` value with no token in it: tsdmart's default `''`, or a `Bearer` of nothing. */
const NO_TOKEN = /^\s*(bearer\s*(null|undefined)?\s*)?$/i;

/**
 * Trims the headers tsdmart sends on every request (`Content-type: application/json` and
 * `Authorization: ""`, GETs included) to what the request needs: no `Content-Type` on a GET or
 * HEAD, which has no body, and no `Authorization` that carries no token. Either one makes a
 * request to dmart on another origin pay a CORS preflight; without them a visitor's GET is a
 * simple request. A real bearer token, and the headers of a request with a body (JSON, a
 * multipart upload), are left as they are. Mutates and returns `headers`.
 */
export function cleanRequestHeaders(
	method: string | undefined,
	headers: AxiosHeaders
): AxiosHeaders {
	const m = (method ?? 'get').toLowerCase();
	if (m === 'get' || m === 'head') headers.delete('Content-Type');
	const auth = headers.get('Authorization');
	if (typeof auth === 'string' && NO_TOKEN.test(auth)) headers.delete('Authorization');
	return headers;
}

export function initDmart(config: AppConfig, onUnauthorized: () => void): void {
	// dmart may sit under a base path (`https://forum.example/api`, spec §6): every URL below is
	// `${dmartUrl}/…`, so the base never keeps a trailing slash.
	cfg = { ...config, dmartUrl: config.dmartUrl.replace(/\/+$/, '') };
	unauthorizedCb = onUnauthorized;
	// tsdmart needs an axios instance before any call (setBaseURL included). withCredentials lets
	// the browser keep dmart's auth_token cookie, which <img> needs for members-only media (spec §6).
	http = axios.create({ baseURL: cfg.dmartUrl, withCredentials: true });
	http.interceptors.request.use(
		(req) => {
			cleanRequestHeaders(req.method, req.headers);
			return req;
		},
		undefined,
		{ synchronous: true }
	);
	Dmart.setAxiosInstance(http);
	Dmart.setBaseURL(cfg.dmartUrl);
	token = null;
	unauthorizedFired = false;
}

function conf(): AppConfig {
	if (!cfg) throw new Error('initDmart() has not been called');
	return cfg;
}

export function setToken(t: string | null): void {
	generation++;
	if (t) {
		token = t;
		unauthorizedFired = false;
		Dmart.setToken(t);
	} else {
		token = null;
		Dmart.clearToken();
	}
}

export function hasToken(): boolean {
	return token !== null;
}

const scope = () => (token ? DmartScope.managed : DmartScope.public);

type Envelope = {
	status?: string;
	error?: { type?: string; code?: number; message?: string; info?: unknown };
};

/** Dig the real error out of a 430 partial-failure envelope (object or string `error`). */
function innerError(
	err: Envelope['error']
): { type?: string; code?: number; message?: string } | null {
	const info = err?.info;
	if (Array.isArray(info)) {
		for (const item of info) {
			const failed = (
				item as {
					failed?: {
						error?: string | { type?: string; code?: number; message?: string };
						error_code?: number;
					}[];
				}
			)?.failed;
			const f = failed?.[0];
			const e = f?.error;
			if (typeof e === 'string' && e) {
				return { message: e, code: f?.error_code, type: err?.type ?? 'request' };
			}
			if (e && typeof e === 'object' && (e.message || e.code)) return e;
		}
	}
	return null;
}

function toDmartError(e: unknown): DmartError {
	if (e instanceof DmartError) return e;
	const resp = (e as { response?: { status?: number; data?: unknown } })?.response;
	if (resp) {
		const status = typeof resp.status === 'number' ? resp.status : null;
		const body = resp.data as Envelope | undefined;
		const err = body && typeof body === 'object' ? body.error : undefined;
		const inner = err?.code === 430 ? innerError(err) : null;
		const src = inner ?? err;
		return new DmartError(
			src?.message ?? (e as Error).message ?? 'Request failed',
			src?.code ?? status ?? 0,
			src?.type ?? 'http',
			status
		);
	}
	return new DmartError((e as Error)?.message ?? 'Network error', 0, 'network', null);
}

function fromEnvelope(body: unknown): DmartError | null {
	if (body === null || body === undefined)
		return new DmartError('Empty response from dmart', 0, 'empty');
	const b = body as Envelope;
	if (b.status === 'failed') {
		const err = b.error;
		const src = (err?.code === 430 ? innerError(err) : null) ?? err;
		return new DmartError(src?.message ?? 'Request failed', src?.code ?? 0, src?.type ?? 'request');
	}
	return null;
}

function isUnauthorized(e: DmartError): boolean {
	// dmart answers permission-denied with HTTP 401 too; only jwtauth means a bad/expired session.
	return e.type === 'jwtauth';
}

/** dmart's InternalErrorCode.LOCKED_ENTRY: another user holds a lock on the entry. */
const LOCKED_ENTRY = 31;

function isLocked(e: DmartError): boolean {
	return e.code === LOCKED_ENTRY || /\bentry is locked by\b/i.test(e.message);
}

function isNotFound(e: DmartError): boolean {
	return (
		e.status === 404 ||
		e.code === 220 ||
		e.code === 404 ||
		(e.type === 'db' && /not found/i.test(e.message))
	);
}

/** Single choke point: normalize, and handle an expired session exactly once. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
	const startGen = generation;
	let err: DmartError;
	try {
		const out = await fn();
		const env = fromEnvelope(out);
		if (!env) return out;
		err = env;
	} catch (e) {
		err = toDmartError(e);
	}
	if (isUnauthorized(err) && token !== null && startGen === generation && !unauthorizedFired) {
		unauthorizedFired = true;
		setToken(null);
		unauthorizedCb();
	}
	throw err;
}

export async function query(
	q: Q,
	opts?: Opts
): Promise<{ records: ResponseRecord[]; total: number }> {
	const space = opts?.space ?? conf().space;
	const body = {
		type: 'search',
		search: '',
		...q,
		space_name: space,
		...(q.join
			? {
					join: q.join.map((j) => ({
						...j,
						query: { type: 'search', search: '', space_name: space, ...j.query }
					}))
				}
			: {})
	} as Q & Record<string, unknown>;
	// tsdmart injects sort_by=created_at when none is set; dmart refuses to order an aggregation
	// by a column that isn't grouped, so give aggregations a group-compatible sort.
	if ((body.type === 'aggregation' || body.type === 'attachments_aggregation') && !body.sort_by) {
		const g = (q.aggregation_data as { group_by?: string[] } | undefined)?.group_by?.[0];
		if (g) body.sort_by = g.replace(/^@/, '');
	}
	const res = await run(() =>
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		Dmart.query(body as any, scope())
	);
	const records = (res?.records ?? []) as unknown as ResponseRecord[];
	return { records, total: res?.attributes?.total ?? records.length };
}

export async function getEntry(
	rt: string,
	subpath: string,
	shortname: string,
	opts?: Opts & { attachments?: boolean }
): Promise<ResponseEntry | null> {
	try {
		const entry = await run(() =>
			Dmart.retrieveEntry(
				{
					// eslint-disable-next-line @typescript-eslint/no-explicit-any
					resource_type: rt as any,
					space_name: opts?.space ?? conf().space,
					subpath,
					shortname,
					retrieve_json_payload: true,
					retrieve_attachments: opts?.attachments ?? false
				},
				scope()
			)
		);
		return entry ?? null;
	} catch (e) {
		if (e instanceof DmartError && (isNotFound(e) || e.type === 'empty')) return null;
		throw e;
	}
}

/** One `/managed/request` carrying `items`, each an entry of `rt` under `subpath`. */
async function sendMany(
	requestType: string,
	rt: string,
	subpath: string,
	items: { shortname: string; attributes: object }[],
	space?: string
) {
	return run(() =>
		Dmart.request({
			space_name: space ?? conf().space,
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			request_type: requestType as any, // 'patch' is valid in dmart but missing from tsdmart's enum
			records: items.map(({ shortname, attributes }) => ({
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				resource_type: rt as any,
				subpath,
				shortname,
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				attributes: attributes as any
			}))
		})
	);
}

async function send(
	requestType: string,
	rt: string,
	subpath: string,
	shortname: string,
	attributes: object,
	space?: string
) {
	return sendMany(requestType, rt, subpath, [{ shortname, attributes }], space);
}

export async function create(
	rt: string,
	subpath: string,
	shortname: string,
	attributes: object,
	opts?: Opts
): Promise<ResponseRecord> {
	const res = await send('create', rt, subpath, shortname, attributes, opts?.space);
	return res.records?.[0] as unknown as ResponseRecord;
}

/**
 * `DELETE /managed/lock/<space>/<subpath>/<shortname>`: releases the caller's own lock, or, with
 * the `unlock` action, someone else's (csdmart LockService.UnlockAsync). No lock is a success.
 */
export async function unlockEntry(subpath: string, shortname: string, opts?: Opts): Promise<void> {
	const space = opts?.space ?? conf().space;
	const sp = subpath.replace(/^\/+|\/+$/g, '') || '__root__';
	const path = `managed/lock/${space}/${sp}/${shortname}`.replace(/\/+/g, '/');
	const client = http;
	if (!client) throw new Error('initDmart() has not been called');
	await run(
		async () =>
			(
				await client.delete(path, {
					headers: token ? { Authorization: `Bearer ${token}` } : {}
				})
			).data
	);
}

/** Runs `write`; with `force`, a LOCKED_ENTRY refusal releases the entry's lock and retries once. */
async function forced<T>(
	force: boolean | undefined,
	entry: { subpath: string; shortname: string; space?: string },
	write: () => Promise<T>
): Promise<T> {
	try {
		return await write();
	} catch (e) {
		if (!force || !(e instanceof DmartError) || !isLocked(e)) throw e;
	}
	await unlockEntry(entry.subpath, entry.shortname, { space: entry.space });
	return write();
}

export async function update(
	rt: string,
	subpath: string,
	shortname: string,
	attributes: object,
	opts?: WriteOpts
): Promise<void> {
	await forced(opts?.force, { subpath, shortname, space: opts?.space }, () =>
		send('update', rt, subpath, shortname, attributes, opts?.space)
	);
}

export async function patch(
	rt: string,
	subpath: string,
	shortname: string,
	attributes: object,
	opts?: WriteOpts
): Promise<void> {
	await forced(opts?.force, { subpath, shortname, space: opts?.space }, () =>
		send('patch', rt, subpath, shortname, attributes, opts?.space)
	);
}

/**
 * Patches several entries of one folder in one request. csdmart patches every record it can and
 * answers with the ones it could not: a rejection means at least one was not patched, and the
 * error describes only the first, so a caller that needs to know which re-reads them.
 */
export async function patchMany(
	rt: string,
	subpath: string,
	items: { shortname: string; attributes: object }[],
	opts?: Opts
): Promise<void> {
	if (!items.length) return;
	await sendMany('patch', rt, subpath, items, opts?.space);
}

export async function remove(
	rt: string,
	subpath: string,
	shortname: string,
	opts?: WriteOpts
): Promise<void> {
	await forced(opts?.force, { subpath, shortname, space: opts?.space }, () =>
		send('delete', rt, subpath, shortname, {}, opts?.space)
	);
}

/**
 * The same delete as `remove`, sent while the page goes away (a closing tab's `pagehide`): a plain
 * `keepalive` fetch with the current token, so the browser finishes it after the page is gone,
 * credentials omitted as the elevated sign-out. Fire and forget: nothing is reported, nothing
 * throws, and without a session or a config nothing is sent.
 */
export function removeOnUnload(rt: string, subpath: string, shortname: string): void {
	if (!cfg || token === null) return;
	const { dmartUrl, space } = cfg;
	try {
		fetch(`${dmartUrl}/managed/request`, {
			method: 'POST',
			keepalive: true,
			credentials: 'omit',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
			body: JSON.stringify({
				space_name: space,
				request_type: 'delete',
				records: [{ resource_type: rt, subpath, shortname, attributes: {} }]
			})
		}).catch(() => {
			// best effort: the page is going away
		});
	} catch {
		// a fetch that throws at once (no fetch, keepalive quota): nothing to do as the page goes
	}
}

/** A move is blocked by a lock on its source only (csdmart EntryService.MoveAsync). */
export async function move(
	rt: string,
	from: PostRef,
	to: PostRef,
	opts?: WriteOpts
): Promise<void> {
	await forced(opts?.force, { ...from, space: opts?.space }, () =>
		send(
			'move',
			rt,
			from.subpath,
			from.shortname,
			{
				src_subpath: from.subpath,
				src_shortname: from.shortname,
				dest_subpath: to.subpath,
				dest_shortname: to.shortname
			},
			opts?.space
		)
	);
}

export async function upload(
	rt: string,
	subpath: string,
	shortname: string,
	file: File,
	attributes?: object
): Promise<ResponseRecord> {
	const res = await run(() =>
		Dmart.uploadWithPayload(
			{
				space_name: conf().space,
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				resource_type: rt as any,
				subpath,
				shortname,
				payload_file: file,
				attributes: attributes as Record<string, unknown> | undefined
			},
			DmartScope.managed
		)
	);
	return res.records?.[0] as unknown as ResponseRecord;
}

export function payloadUrl(rt: string, subpath: string, shortname: string, ext: string): string {
	const { dmartUrl, space } = conf();
	const sp = subpath.replace(/^\/+|\/+$/g, '');
	const mid = sp ? `${sp}/` : '';
	return `${dmartUrl}/${hasToken() ? 'managed' : 'public'}/payload/${rt}/${space}/${mid}${shortname}.${ext}`;
}

/**
 * dmart's own upload limit in MB (its MAX_UPLOAD_SIZE_MB, served by `GET /public/client-config`),
 * or null when it doesn't say.
 */
export async function uploadLimitMb(): Promise<number | null> {
	const res = await fetch(`${conf().dmartUrl}/public/client-config`, { credentials: 'omit' });
	if (!res.ok) return null;
	const body = (await res.json().catch(() => null)) as { attributes?: unknown } | null;
	const v = (body?.attributes as { max_upload_size_mb?: unknown } | undefined)?.max_upload_size_mb;
	return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The bytes at a payload URL (a file being downloaded), fetched with the session's token when
 * there is one. Throws a DmartError when dmart refuses.
 */
export async function fetchPayload(url: string): Promise<Blob> {
	const res = await fetch(url, {
		credentials: 'omit',
		headers: token ? { Authorization: `Bearer ${token}` } : {}
	});
	if (!res.ok) throw new DmartError(`HTTP ${res.status}`, res.status, 'http', res.status);
	return res.blob();
}

/** The signed-in dmart account, as `GET /user/profile` describes it. */
export interface AccountProfile {
	shortname: string;
	roles: string[];
	email: string | null;
	displayname: string | null;
}

type Translation = { en?: string | null; ar?: string | null; ku?: string | null };

/**
 * Session probe (`GET /user/profile`). Resolves null when there is no token, or when dmart
 * rejects it: the token is then dropped *quietly*, without onUnauthorized, because a stale
 * token found at boot is not a mid-use expiry. Other failures throw a DmartError.
 * csdmart answers a dead token here with HTTP 401 `{type:'auth', code:49, 'login required'}`,
 * not jwtauth; /user/profile has no permission checks, so any 401 means "no session".
 */
export async function getProfile(): Promise<AccountProfile | null> {
	if (token === null) return null;
	const startGen = generation;
	let rec: { shortname?: string; attributes?: Record<string, unknown> } | undefined;
	try {
		const res = await Dmart.getProfile();
		const env = fromEnvelope(res);
		if (env) throw env;
		rec = res.records?.[0] as typeof rec;
	} catch (e) {
		const err = toDmartError(e);
		if (isUnauthorized(err) || err.status === 401 || (err.type === 'auth' && err.code === 49)) {
			if (startGen === generation) setToken(null);
			return null;
		}
		throw err;
	} finally {
		// tsdmart caches these; montada keeps only its token, locale and scheme in localStorage.
		try {
			localStorage.removeItem('roles');
			localStorage.removeItem('permissions');
		} catch {
			// no storage (tests, privacy mode)
		}
	}
	if (!rec?.shortname) return null;
	const a = rec.attributes ?? {};
	const dn = (a.displayname ?? {}) as Translation;
	return {
		shortname: rec.shortname,
		roles: Array.isArray(a.roles) ? (a.roles as string[]) : [],
		email: typeof a.email === 'string' && a.email ? a.email : null,
		displayname: dn.en || dn.ar || dn.ku || null
	};
}

/** `POST /user/logout`, best effort; the local token is always dropped. Never fires onUnauthorized. */
export async function logout(): Promise<void> {
	try {
		if (token !== null) await Dmart.logout();
	} catch {
		// expired or offline: signing out locally is what matters
	} finally {
		setToken(null);
	}
}

/**
 * `POST /user/delete`: the signed-in account deletes itself (csdmart's self-delete; with dmart's
 * default USER_DELETION_MODE it is a soft delete: no sign-in, the account is unreadable, what it
 * owns stays, nobody can undo it and the name stays taken). The token dies with the account, so
 * it is dropped at once: a request still in flight that fails with it is then not taken for an
 * expired session (run() checks the generation). Then dmart's `auth_token` cookie is cleared
 * (its logout needs no live session); best effort. Resolves once the account is gone.
 */
export async function deleteOwnAccount(): Promise<void> {
	const client = http;
	if (!client) throw new Error('initDmart() has not been called');
	const bearer = token;
	if (bearer === null) throw new DmartError('login required', 49, 'auth', 401);
	await run(
		async () =>
			(await client.post('user/delete', {}, { headers: { Authorization: `Bearer ${bearer}` } }))
				.data
	);
	setToken(null);
	try {
		await client.post('user/logout', {});
	} catch {
		// the cookie expires on its own; the session is gone either way
	}
}

/** What the forum's services need from dmart: the client's own session, or an elevated one. */
export interface DmartOps {
	query(q: Q, opts?: { space?: string }): Promise<{ records: ResponseRecord[]; total: number }>;
	getEntry(
		rt: string,
		subpath: string,
		shortname: string,
		opts?: { space?: string }
	): Promise<ResponseEntry | null>;
	create(
		rt: string,
		subpath: string,
		shortname: string,
		attributes: object,
		opts?: { space?: string }
	): Promise<void>;
	update(
		rt: string,
		subpath: string,
		shortname: string,
		attributes: object,
		opts?: { space?: string }
	): Promise<void>;
	remove(rt: string, subpath: string, shortname: string, opts?: { space?: string }): Promise<void>;
	/**
	 * `GET /info/settings` (global admin only): the server's settings by their snake_case names
	 * (`enforce_folder_content_policy`, …), `{}` when the answer carries none.
	 */
	serverSettings(): Promise<Record<string, unknown>>;
}

/** `/info/settings` answers `{ status, attributes: { <setting>: … } }`: the settings themselves. */
function settingsOf(body: unknown): Record<string, unknown> {
	const a = (body as { attributes?: unknown } | null)?.attributes;
	return a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : {};
}

/** `GET <path>` with the client's current token, plain fetch: a refusal never expires the session. */
async function plainGet(path: string, bearer: string | null): Promise<unknown> {
	const res = await fetch(`${conf().dmartUrl}${path}`, {
		credentials: 'omit',
		headers: bearer ? { Authorization: `Bearer ${bearer}` } : {}
	});
	let data: unknown = null;
	try {
		data = await res.json();
	} catch {
		// non-JSON body
	}
	const env = data ? fromEnvelope(data) : null;
	if (env) {
		env.status = res.status;
		throw env;
	}
	if (!res.ok) throw new DmartError(`HTTP ${res.status}`, res.status, 'http', res.status);
	return data;
}

/** The client's own session. */
export const selfOps: DmartOps = {
	query: (q, opts) => query(q, opts),
	getEntry: (rt, subpath, shortname, opts) => getEntry(rt, subpath, shortname, opts),
	create: async (rt, subpath, shortname, attributes, opts) => {
		await create(rt, subpath, shortname, attributes, opts);
	},
	update: (rt, subpath, shortname, attributes, opts) =>
		update(rt, subpath, shortname, attributes, opts),
	remove: (rt, subpath, shortname, opts) => remove(rt, subpath, shortname, opts),
	serverSettings: async () => settingsOf(await plainGet('/info/settings', token))
};

/**
 * A csdmart global administrator's sign-in, held for one piece of work. Everything about it
 * lives in the closure of openElevatedSession: the password, the code and the token never reach
 * storage, a store, a log or the client's own session.
 */
export interface ElevatedSession {
	readonly ops: DmartOps;
	readonly open: boolean;
	/** Signs out (once). Safe to call again. */
	close(): Promise<void>;
}

/** An elevated session signs itself out after this long. */
export const ELEVATED_MAX_AGE_MS = 10 * 60_000;

/**
 * Signs in as another (global admin) account without touching the current session: plain fetch,
 * credentials omitted, so the auth cookie stays. `otp` is the emailed one-time code an admin
 * account needs (dmart answers 115 without it, ruling R22). After the sign-in `/info/manifest`
 * proves the account is a global admin; if not it is signed out and `not_global_admin` is thrown
 * before anything is written. The session closes on `close()` and after `maxAgeMs`; ops after
 * that reject with type `session_closed`.
 */
export async function openElevatedSession(
	c: { shortname: string; password: string; otp?: string },
	o?: { maxAgeMs?: number }
): Promise<ElevatedSession> {
	const { dmartUrl, space } = conf();
	const call = async (method: 'GET' | 'POST', path: string, body: unknown, bearer?: string) => {
		const res = await fetch(`${dmartUrl}${path}`, {
			method,
			credentials: 'omit',
			// the sign-out may be sent while the page is going away
			keepalive: path === '/user/logout',
			headers: {
				'Content-Type': 'application/json',
				...(bearer ? { Authorization: `Bearer ${bearer}` } : {})
			},
			...(method === 'POST' ? { body: JSON.stringify(body) } : {})
		});
		let data: unknown = null;
		try {
			data = await res.json();
		} catch {
			// non-JSON body
		}
		const env = data ? fromEnvelope(data) : null;
		if (env) {
			env.status = res.status;
			throw env;
		}
		if (!res.ok) throw new DmartError(`HTTP ${res.status}`, res.status, 'http', res.status);
		return data as {
			records?: { attributes?: { access_token?: string } }[];
			attributes?: { total?: number };
		} | null;
	};

	const otp = c.otp?.trim();
	const login = await call('POST', '/user/login', {
		shortname: c.shortname,
		password: c.password,
		...(otp ? { otp } : {})
	});
	const bearer = login?.records?.[0]?.attributes?.access_token;
	if (!bearer) throw new DmartError('Login did not return a token', 0, 'auth');

	let isOpen = true;
	let closing: Promise<void> | null = null;
	const close = (): Promise<void> => {
		if (!closing) {
			isOpen = false;
			clearTimeout(timer);
			closing = call('POST', '/user/logout', {}, bearer).then(
				() => undefined,
				() => undefined // best effort
			);
		}
		return closing;
	};

	// the hard stop starts at sign-in, so a stalled manifest check cannot outlive it
	const timer = setTimeout(() => void close(), o?.maxAgeMs ?? ELEVATED_MAX_AGE_MS);

	// Only a refusal means "not a global admin"; a network failure is rethrown as it is.
	try {
		await call('GET', '/info/manifest', null, bearer);
	} catch (e) {
		await close();
		const err = toDmartError(e);
		if (err.type === 'network') throw err;
		throw new DmartError('Not a global administrator', err.code, 'not_global_admin', err.status);
	}

	const live = async <T>(fn: () => Promise<T>): Promise<T> => {
		if (!isOpen) throw new DmartError('The elevated session is closed', 0, 'session_closed');
		try {
			return await fn();
		} catch (e) {
			throw toDmartError(e);
		}
	};
	const write = (
		requestType: string,
		rt: string,
		subpath: string,
		shortname: string,
		attributes: object,
		opts?: { space?: string }
	) =>
		live(async () => {
			await call(
				'POST',
				'/managed/request',
				{
					space_name: opts?.space ?? space,
					request_type: requestType,
					records: [{ resource_type: rt, subpath, shortname, attributes }]
				},
				bearer
			);
		});

	const ops: DmartOps = {
		query: (q, opts) =>
			live(async () => {
				const body = {
					type: 'search',
					search: '',
					sort_type: 'ascending',
					sort_by: 'created_at',
					...q,
					space_name: opts?.space ?? space,
					subpath: q.subpath.replace(/\/+/g, '/')
				} as Q & Record<string, unknown>;
				if (
					(body.type === 'aggregation' || body.type === 'attachments_aggregation') &&
					!q.sort_by
				) {
					const g = (q.aggregation_data as { group_by?: string[] } | undefined)?.group_by?.[0];
					if (g) body.sort_by = g.replace(/^@/, '');
				}
				const res = await call('POST', '/managed/query', body, bearer);
				const records = (res?.records ?? []) as unknown as ResponseRecord[];
				return { records, total: res?.attributes?.total ?? records.length };
			}),
		getEntry: (rt, subpath, shortname, opts) =>
			live(async () => {
				const sp = !subpath || subpath === '/' ? '__root__' : subpath;
				const url =
					`/managed/entry/${rt}/${opts?.space ?? space}/${sp}/${shortname}` +
					'?retrieve_json_payload=true&retrieve_attachments=false';
				try {
					const entry = await call('GET', url.replace(/\/+/g, '/'), null, bearer);
					return (entry ?? null) as ResponseEntry | null;
				} catch (e) {
					const err = toDmartError(e);
					if (isNotFound(err) || err.type === 'empty') return null;
					throw err;
				}
			}),
		create: (rt, subpath, shortname, attributes, opts) =>
			write('create', rt, subpath, shortname, attributes, opts),
		update: (rt, subpath, shortname, attributes, opts) =>
			write('update', rt, subpath, shortname, attributes, opts),
		remove: (rt, subpath, shortname, opts) => write('delete', rt, subpath, shortname, {}, opts),
		serverSettings: () =>
			live(async () => settingsOf(await call('GET', '/info/settings', null, bearer)))
	};

	// pagehide is handled by the prompt that owns the session; this is the hard stop
	return {
		ops,
		get open() {
			return isOpen;
		},
		close
	};
}

/**
 * True when the client's current token belongs to a csdmart global administrator
 * (`/info/manifest` answers only to one). Plain fetch: never fires onUnauthorized; any failure is false.
 */
export async function isGlobalAdmin(): Promise<boolean> {
	if (token === null) return false;
	try {
		await plainGet('/info/manifest', token);
		return true;
	} catch {
		return false;
	}
}

/** The plugin names of a `/info/manifest` body: `{ attributes: { plugins: string[] } }`. */
export function pluginNames(body: unknown): string[] {
	const plugins = (body as { attributes?: { plugins?: unknown } } | null)?.attributes?.plugins;
	return Array.isArray(plugins) ? plugins.filter((p): p is string => typeof p === 'string') : [];
}

/** What Montada's own `montada_api` plugin says of the Montada plugins installed beside it. */
export interface MontadaStatus {
	/** The forum space the plugins were installed for. */
	space: string;
	/** The installed plugins by name (a name that is missing is not installed). */
	plugins: Record<string, { active: boolean; version: string | null; run?: PluginRun }>;
}

/**
 * A timed plugin's last run (montada_jobs): when, how long ago by the server's clock, whether it
 * worked, and whether the forum was ready for it (its "Update forum" marker).
 */
export interface PluginRun {
	at: Date;
	ageMs: number;
	ok: boolean;
	ready: boolean;
}

function pluginRunOf(v: unknown): PluginRun | undefined {
	const r = v as { at?: unknown; age_ms?: unknown; ok?: unknown; ready?: unknown } | null;
	if (!r || typeof r !== 'object' || typeof r.at !== 'string') return undefined;
	const at = new Date(r.at);
	if (Number.isNaN(at.getTime()) || typeof r.age_ms !== 'number' || !(r.age_ms >= 0))
		return undefined;
	return { at, ageMs: r.age_ms, ok: r.ok === true, ready: r.ready === true };
}

/** A `/montada_api/status` body as MontadaStatus; null when it is not one. */
export function montadaStatusOf(body: unknown): MontadaStatus | null {
	const a = (body as { attributes?: { space?: unknown; plugins?: unknown } } | null)?.attributes;
	if (typeof a?.space !== 'string' || !a.plugins || typeof a.plugins !== 'object') return null;
	const plugins: MontadaStatus['plugins'] = {};
	for (const [name, p] of Object.entries(a.plugins as Record<string, unknown>)) {
		const v = p as { active?: unknown; version?: unknown; run?: unknown } | null;
		if (!v || typeof v !== 'object') continue;
		const run = pluginRunOf(v.run);
		plugins[name] = {
			active: v.active === true,
			version: typeof v.version === 'string' ? v.version : null,
			...(run ? { run } : {})
		};
	}
	return { space: a.space, plugins };
}

/**
 * Montada's plugins as its `montada_api` plugin reports them (`GET /montada_api/status`; dmart
 * answers a plugin route to any signed-in account, never to a visitor). Null without a session,
 * when montada_api is not installed, or on any failure; plain fetch, so a refusal never counts
 * as an expired session.
 */
export async function montadaStatus(): Promise<MontadaStatus | null> {
	if (token === null) return null;
	try {
		return montadaStatusOf(await plainGet('/montada_api/status', token));
	} catch {
		return null;
	}
}

/** A `/montada_api/push-key` body's VAPID public key (a 65-octet point, base64url); null otherwise. */
export function pushKeyOf(body: unknown): string | null {
	const k = (body as { attributes?: { public_key?: unknown } } | null)?.attributes?.public_key;
	return typeof k === 'string' && /^[A-Za-z0-9_-]{86,88}$/.test(k) ? k : null;
}

/**
 * The forum's VAPID public key for phone notifications, from Montada's `montada_api` plugin
 * (`GET /montada_api/push-key`, answered while `montada_push` runs). Null without a session,
 * when the route doesn't answer, or on any failure; plain fetch, so a refusal never counts as an
 * expired session.
 */
export async function montadaPushKey(): Promise<string | null> {
	if (token === null) return null;
	try {
		return pushKeyOf(await plainGet('/montada_api/push-key', token));
	} catch {
		return null;
	}
}

/** A link preview as Montada's `montada_api` plugin makes it (`GET /montada_api/preview`). */
export interface PreviewAnswer {
	url: string;
	site: string;
	title: string;
	description: string;
	/** The picture fetched by the server: its type (by its bytes) and its bytes, base64. */
	image: { type: string; data: string } | null;
}

/** A `/montada_api/preview` body as a PreviewAnswer; null when it is not one. */
export function previewAnswerOf(body: unknown): PreviewAnswer | null {
	const a = (body as { attributes?: Record<string, unknown> } | null)?.attributes;
	if (!a || typeof a.url !== 'string') return null;
	const text = (v: unknown) => (typeof v === 'string' ? v : '');
	const img = a.image as { type?: unknown; data?: unknown } | null | undefined;
	const image =
		img &&
		typeof img.type === 'string' &&
		/^image\/(png|jpeg|webp|gif)$/.test(img.type) &&
		typeof img.data === 'string' &&
		img.data.length > 0
			? { type: img.type, data: img.data }
			: null;
	return {
		url: a.url,
		site: text(a.site),
		title: text(a.title),
		description: text(a.description),
		image
	};
}

/**
 * The preview of `url` from Montada's `montada_api` plugin (`GET /montada_api/preview?url=`,
 * members only). `refused` is the plugin's code when it made none: 404 no preview, 403 previews
 * off, 429 too many, 0 when the route didn't answer at all. Plain fetch, so a refusal never
 * counts as an expired session.
 */
export async function montadaPreview(
	url: string
): Promise<{ preview: PreviewAnswer } | { refused: number }> {
	if (token === null) return { refused: 0 };
	try {
		const p = previewAnswerOf(
			await plainGet(`/montada_api/preview?url=${encodeURIComponent(url)}`, token)
		);
		return p ? { preview: p } : { refused: 0 };
	} catch (e) {
		return { refused: e instanceof DmartError ? e.code : 0 };
	}
}

/**
 * The dmart plugins that are active, from `/info/manifest`. dmart answers that only to a
 * global admin, so this needs the setup wizard's admin session (setToken); plain fetch, so a
 * refusal never counts as an expired session.
 */
export async function activePlugins(): Promise<string[]> {
	const res = await fetch(`${conf().dmartUrl}/info/manifest`, {
		credentials: 'omit',
		headers: token ? { Authorization: `Bearer ${token}` } : {}
	});
	let data: unknown = null;
	try {
		data = await res.json();
	} catch {
		// non-JSON body
	}
	const env = data ? fromEnvelope(data) : null;
	if (env) throw env;
	if (!res.ok) throw new DmartError(`HTTP ${res.status}`, res.status, 'http', res.status);
	return pluginNames(data);
}

// ---------------------------------------------------------------------------------------------
// Account endpoints (sign-in, codes, sign-up, reset). Sign-ins resolve with the access token and
// leave the client's session as it was: the caller decides what to do with the token
// (session.signIn for a forum user; setToken for the setup wizard's in-memory admin session).

export type OtpPurposeName = 'login' | 'register' | 'reset';

type TokenResponse = { records?: { attributes?: { access_token?: unknown } }[] };

async function tokenFrom(call: () => Promise<unknown>): Promise<string> {
	try {
		const res = (await run(call)) as TokenResponse | null;
		const t = res?.records?.[0]?.attributes?.access_token;
		if (typeof t !== 'string' || !t)
			throw new DmartError('Login did not return a token', 0, 'auth');
		return t;
	} finally {
		// tsdmart's login switches its own bearer header on success; only setToken() may do that.
		if (token) Dmart.setToken(token);
		else Dmart.clearToken();
	}
}

/** `POST /user/login {shortname, password[, otp]}`; `otp` is the second step after OTP_NEEDED (115). */
export async function login(shortname: string, password: string, otp?: string): Promise<string> {
	return tokenFrom(() => Dmart.login(shortname, password, otp ? { otp } : undefined));
}

/** `POST /user/login` by email: `{email, password}` or, for a login code, `{email, otp}`. */
export async function loginBy(
	credentials: { email: string; otp?: string },
	password?: string
): Promise<string> {
	return tokenFrom(() => Dmart.loginBy(credentials, password as string));
}

/** `POST /user/otp-request`. dmart answers 200 whether or not an account has that email. */
export async function otpRequest(
	purpose: OtpPurposeName,
	email: string,
	acceptLanguage?: string
): Promise<void> {
	await run(() =>
		Dmart.otpRequest(
			{ purpose: purpose as import('@edraj/tsdmart').SendOTPRequest['purpose'], email },
			acceptLanguage ?? null
		)
	);
}

/** `POST /user/create {shortname, attributes}` (self-registration with the emailed code). */
export async function createUser(
	shortname: string,
	attributes: Record<string, unknown>
): Promise<void> {
	await run(() => Dmart.createUser({ shortname, attributes }));
}

/** `GET /user/check-existing?<prop>=<value>`: unique is false when taken or not allowed. */
export async function checkExisting(
	prop: 'shortname' | 'email',
	value: string
): Promise<{ unique: boolean; message: string | null }> {
	const res = (await run(() => Dmart.checkExisting(prop, encodeURIComponent(value)))) as {
		attributes?: { unique?: unknown; message?: unknown };
	} | null;
	const a = res?.attributes;
	return {
		unique: a?.unique === true,
		message: typeof a?.message === 'string' && a.message ? a.message : null
	};
}

/** `POST /user/password-reset-confirm {email, otp, password}`. */
export async function passwordResetConfirm(r: {
	email: string;
	otp: string;
	password: string;
}): Promise<void> {
	await run(() => Dmart.passwordResetConfirm(r));
}

/**
 * `POST <dmart><path>` through fetch with credentials omitted, so the browser neither sends
 * nor stores a dmart cookie, and with no bearer but `bearer`'s: outside the client's session.
 * Resolves with the JSON envelope (a failed one too: pass it through run()).
 */
async function postDetached(path: string, body: object, bearer?: string): Promise<unknown> {
	const res = await fetch(`${conf().dmartUrl}${path}`, {
		method: 'POST',
		credentials: 'omit',
		headers: {
			'Content-Type': 'application/json',
			...(bearer ? { Authorization: `Bearer ${bearer}` } : {})
		},
		body: JSON.stringify(body)
	});
	let data: unknown = null;
	try {
		data = await res.json();
	} catch {
		// non-JSON body
	}
	if (!data || typeof data !== 'object') {
		throw new DmartError(`HTTP ${res.status}`, res.status, 'http', res.status);
	}
	return data;
}

/**
 * Like login(), but through fetch with credentials omitted, so the browser stores no dmart
 * `auth_token` cookie: for a token that must live in memory only (the setup wizard's global
 * admin). Make it the session with setToken(); logout() ends it on the server.
 */
export async function loginInMemory(
	shortname: string,
	password: string,
	otp?: string
): Promise<string> {
	return tokenFrom(() =>
		postDetached('/user/login', { shortname, password, ...(otp ? { otp } : {}) })
	);
}

/**
 * Like createUser(), for someone else's account (the setup wizard's new forum admin): dmart
 * signs a new account in at once, and this browser keeps none of it. Through fetch with
 * credentials omitted (no `auth_token` cookie) and no bearer, then the new account's session
 * is ended with its own token (best effort). The client's session is left as it was.
 */
export async function createUserDetached(
	shortname: string,
	attributes: Record<string, unknown>
): Promise<void> {
	const res = (await run(() =>
		postDetached('/user/create', { shortname, attributes })
	)) as TokenResponse | null;
	const t = res?.records?.[0]?.attributes?.access_token;
	if (typeof t !== 'string' || !t) return;
	try {
		await postDetached('/user/logout', {}, t);
	} catch {
		// the token is dropped either way; it expires on its own
	}
}
