import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		type: string;
		status: number | null;
		constructor(message: string, code = 0, type = 'unknown', status: number | null = null) {
			super(message);
			this.code = code;
			this.type = type;
			this.status = status;
		}
	}
	return { DmartError, getEntry: vi.fn(), create: vi.fn() };
});
vi.mock('$lib/dmart/client', () => c);
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));

import { checkInvite, redeemInvite } from './invites';

const CODE = 'ab'.repeat(15);
const NOW = Date.UTC(2026, 11, 9);
const use = (shortname: string, owner = shortname) => ({
	resource_type: 'json',
	shortname,
	subpath: `invites/${CODE}`,
	attributes: { owner_shortname: owner }
});
const entry = (body: Record<string, unknown>, uses: unknown[] = [], schema = 'invite') => ({
	shortname: CODE,
	payload: { content_type: 'json', schema_shortname: schema, body },
	attachments: { json: uses }
});

beforeEach(() => {
	c.getEntry.mockReset();
	c.create.mockReset();
});

describe('checkInvite', () => {
	it('reads the invite by its name, with its uses', async () => {
		c.getEntry.mockResolvedValue(entry({ max_uses: 2 }, [use('bob')]));
		expect(await checkInvite(CODE, NOW)).toBe('valid');
		expect(c.getEntry).toHaveBeenCalledWith('content', '/invites', CODE, { attachments: true });
	});

	it('used up counts each member once: a record for its owner, the notifier’s for the member it names', async () => {
		c.getEntry.mockResolvedValue(
			entry({ max_uses: 2 }, [use('bob'), use('carol', 'montada_notifier'), use('c1', 'carol')])
		);
		expect(await checkInvite(CODE, NOW)).toBe('used_up');
		// one member's records, however named, are one use
		c.getEntry.mockResolvedValue(entry({ max_uses: 2 }, [use('bob'), use('x', 'bob')]));
		expect(await checkInvite(CODE, NOW)).toBe('valid');
	});

	it('expired and revoked', async () => {
		c.getEntry.mockResolvedValue(entry({ max_uses: 2, expires_at: NOW }));
		expect(await checkInvite(CODE, NOW)).toBe('expired');
		c.getEntry.mockResolvedValue(entry({ max_uses: 2, revoked: true }));
		expect(await checkInvite(CODE, NOW)).toBe('revoked');
	});

	it('invalid: a malformed code (never asked), a missing invite, another schema', async () => {
		expect(await checkInvite('nope', NOW)).toBe('invalid');
		expect(c.getEntry).not.toHaveBeenCalled();
		c.getEntry.mockResolvedValue(null);
		expect(await checkInvite(CODE, NOW)).toBe('invalid');
		c.getEntry.mockResolvedValue(entry({ max_uses: 2 }, [], 'profile'));
		expect(await checkInvite(CODE, NOW)).toBe('invalid');
	});

	it.each([
		// dmart 1.8's answer for a missing entry, and for one the visitor may not read (a forum
		// "Update forum" hasn't brought invites to), when getEntry passes it on
		['not found (404, code 220)', new c.DmartError('Resource not found', 220, 'request', 404)],
		['not found (no body)', new c.DmartError('HTTP 404', 404, 'http', 404)],
		// a dmart that refuses a read without a grant rather than hide the entry
		['no grant (401 "not allowed")', new c.DmartError('not allowed', 401, 'request', 401)],
		['no grant (403)', new c.DmartError('forbidden', 401, 'request', 403)],
		['no grant, in a failed envelope', new c.DmartError('not allowed', 401, 'auth', null)]
	])('invalid: %s', async (_name, err) => {
		c.getEntry.mockRejectedValue(err);
		expect(await checkInvite(CODE, NOW)).toBe('invalid');
	});

	it.each([
		['offline', new c.DmartError('offline', 0, 'network')],
		['the visitors’ per-minute limit (429)', new c.DmartError('HTTP 429', 429, 'http', 429)],
		['the limit, with an envelope', new c.DmartError('Too many requests', 401, 'request', 429)],
		['dmart failing (500)', new c.DmartError('HTTP 500', 500, 'http', 500)],
		['dmart unreachable behind a proxy (502)', new c.DmartError('HTTP 502', 502, 'http', 502)],
		['a db error (500, code 220)', new c.DmartError('db down', 220, 'db', 500)],
		['a dead session', new c.DmartError('Invalid Token', 49, 'jwtauth', 401)],
		['a refused request of another kind', new c.DmartError('bad request', 400, 'request', 400)],
		['something else', new Error('boom')]
	])('no answer, so it throws (the page offers a retry): %s', async (_name, err) => {
		c.getEntry.mockRejectedValue(err);
		await expect(checkInvite(CODE, NOW)).rejects.toBe(err);
	});
});

describe('redeemInvite', () => {
	it('writes a json attachment on the invite, named by dmart (it counts for its owner)', async () => {
		c.create.mockResolvedValue({});
		await redeemInvite(CODE);
		expect(c.create).toHaveBeenCalledWith(
			'json',
			`/invites/${CODE}`,
			'auto',
			expect.objectContaining({ is_active: true, payload: expect.any(Object) })
		);
	});

	it('a refusal throws; a malformed code is never written', async () => {
		c.create.mockRejectedValueOnce(new c.DmartError('refused', 401, 'auth'));
		await expect(redeemInvite(CODE)).rejects.toThrow('refused');
		c.create.mockClear();
		await redeemInvite('bad');
		expect(c.create).not.toHaveBeenCalled();
	});
});
