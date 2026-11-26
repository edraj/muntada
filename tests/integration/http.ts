/* eslint-disable @typescript-eslint/no-explicit-any */
// Multi-user raw dmart client for integration tests. tsdmart (and so client.ts) is a
// singleton holding one token, so tests that act as several users at once use fetch.
import { randomBytes } from 'node:crypto';
import { DMART_URL, SPACE, loadDevSecrets } from './env';

async function parse(res: Response): Promise<any> {
	const text = await res.text();
	if (!text) return { status: res.ok ? 'success' : 'failed', http: res.status };
	try {
		const body = JSON.parse(text);
		if (body && typeof body === 'object' && !Array.isArray(body)) body.http ??= res.status;
		return body;
	} catch {
		return { status: 'failed', http: res.status, text };
	}
}

export function api(token?: string): {
	query(body: object): Promise<any>;
	request(body: object): Promise<any>;
	entry(path: string): Promise<any>;
	raw(method: string, path: string, body?: object): Promise<Response>;
} {
	const raw = (method: string, path: string, body?: object): Promise<Response> =>
		fetch(DMART_URL + path, {
			method,
			headers: {
				...(body ? { 'content-type': 'application/json' } : {}),
				...(token ? { authorization: `Bearer ${token}` } : {})
			},
			body: body ? JSON.stringify(body) : undefined
		});
	const scope = token ? 'managed' : 'public';
	return {
		/** POST /{managed|public}/query. Resolves with the envelope, also on failure. */
		query: async (body) =>
			parse(await raw('POST', `/${scope}/query`, { type: 'search', search: '', ...body })),
		/** POST /managed/request. Resolves with the envelope, also on failure. */
		request: async (body) => parse(await raw('POST', '/managed/request', body)),
		/** GET /{managed|public}/entry/<rt>/<space>/<subpath>/<shortname> with the JSON payload. */
		entry: async (path) =>
			parse(
				await raw(
					'GET',
					`/${scope}/entry/${path.replace(/^\/+/, '')}?retrieve_json_payload=true&retrieve_attachments=true`
				)
			),
		raw
	};
}

export async function login(shortname: string, password: string): Promise<any> {
	return parse(await api().raw('POST', '/user/login', { shortname, password }));
}

export function tokenOf(res: any): string {
	const t = res?.records?.[0]?.attributes?.access_token;
	if (typeof t !== 'string' || !t) throw new Error(`login failed: ${JSON.stringify(res?.error)}`);
	return t;
}

const isEmpty = (v: unknown): boolean =>
	v === '' ||
	v === null ||
	v === undefined ||
	(Array.isArray(v) && v.length === 0) ||
	(typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0);

/**
 * `v` as dmart 1.7.14 and later return a payload: without the `""`, `null`, `[]` and `{}` values
 * of its objects, at every depth (an object left empty by that goes too; array items stay).
 * dmart 1.7.13 and older return them. Applied to a stored body and to what a test expects of it,
 * a check holds on both.
 */
export function dropEmpty<T>(v: T): T {
	if (Array.isArray(v)) return v.map(dropEmpty) as T;
	if (!v || typeof v !== 'object') return v;
	const out: Record<string, unknown> = {};
	for (const [k, x] of Object.entries(v)) {
		const y = dropEmpty(x);
		if (!isEmpty(y)) out[k] = y;
	}
	return out as T;
}

let cachedAdmin: string | null = null;

/** A session for the bootstrap `dmart` global admin (re-logs in when the cached one died). */
export async function adminToken(): Promise<string> {
	if (cachedAdmin) {
		const probe = await api(cachedAdmin).raw('GET', '/user/profile');
		if (probe.ok) return cachedAdmin;
	}
	cachedAdmin = tokenOf(await login('dmart', loadDevSecrets().adminPassword));
	return cachedAdmin;
}

export function strongPassword(): string {
	// dmart's rule: 8-64 chars, at least one digit and one uppercase letter.
	return `Mt9${randomBytes(12).toString('hex')}`;
}

/** Self-registers `shortname` through the register OTP (dmart's sign-up), then logs in. */
export async function registerAs(
	shortname: string,
	password: string,
	email = `${shortname}@montada.test`
): Promise<{ shortname: string; token: string; password: string; email: string }> {
	const { mockOtp } = loadDevSecrets();
	const anon = api();
	const otp = await parse(
		await anon.raw('POST', '/user/otp-request', { purpose: 'register', email })
	);
	if (otp.status !== 'success') throw new Error(`otp-request failed: ${JSON.stringify(otp)}`);
	const created = await parse(
		await anon.raw('POST', '/user/create', {
			shortname,
			attributes: { email, password, email_otp: mockOtp, displayname: shortname }
		})
	);
	if (created.status !== 'success')
		throw new Error(`/user/create failed: ${JSON.stringify(created)}`);
	return { shortname, token: tokenOf(await login(shortname, password)), password, email };
}

/** Self-registers `${prefix}_${random6}` (see registerAs). */
export function registerUser(
	prefix: string
): Promise<{ shortname: string; token: string; password: string; email: string }> {
	return registerAs(`${prefix}_${randomBytes(3).toString('hex')}`, strongPassword());
}

/** As the global admin, sets `user`'s roles to exactly `roles` (dropping the sign-up default). */
export async function grantRoles(user: string, roles: string[]): Promise<void> {
	const res = await api(await adminToken()).request({
		request_type: 'update',
		space_name: 'management',
		records: [{ resource_type: 'user', subpath: 'users', shortname: user, attributes: { roles } }]
	});
	if (res.status !== 'success')
		throw new Error(`grantRoles(${user}) failed: ${JSON.stringify(res)}`);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * dmart's live events as `token` would hear them (`/ws`, as the front end's live store connects):
 * subscribes to `subpath` of the test space (`notification_subscription`), waits for dmart's
 * answer, runs `during` (the writes to listen for), then listens `ms` more. `subscribed` is
 * dmart's answer; `frames` holds every later frame (parsed JSON), the subscription answer and the
 * connection greeting left out.
 */
export async function wsFrames(
	token: string,
	subpath: string,
	ms: number,
	during?: () => Promise<unknown>
): Promise<{ subscribed: boolean; frames: unknown[] }> {
	const ws = new WebSocket(
		`${DMART_URL.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(token)}`
	);
	const frames: unknown[] = [];
	let answer: (ok: boolean) => void = () => {};
	const answered = new Promise<boolean>((resolve) => (answer = resolve));
	ws.onmessage = (m) => {
		let msg: any;
		try {
			msg = JSON.parse(String(m.data));
		} catch {
			frames.push(m.data);
			return;
		}
		if (msg?.type === 'connection_response') return;
		const status = msg?.type === 'notification_subscription' ? msg?.message?.status : undefined;
		if (status === 'success' || status === 'failed') answer(status === 'success');
		else frames.push(msg);
	};
	try {
		await new Promise<void>((resolve, reject) => {
			ws.onopen = () => resolve();
			ws.onerror = () => reject(new Error('the websocket did not open'));
		});
		ws.send(
			JSON.stringify({
				type: 'notification_subscription',
				space_name: SPACE,
				subpath: '/' + subpath.replace(/^\/+/, '')
			})
		);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const subscribed = await Promise.race([
			answered,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('dmart never answered the subscription')), 5000);
			})
		]).finally(() => clearTimeout(timer));
		await during?.();
		await sleep(ms);
		return { subscribed, frames };
	} finally {
		ws.close();
	}
}
