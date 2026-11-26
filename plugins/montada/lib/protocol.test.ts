// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CALLBACK_LIMIT, createHost } from './protocol.mjs';

/** A host on fake stdin/stdout: `send` writes a frame to it, `next` reads its next line. */
function harness() {
	const input = new PassThrough();
	const out: string[] = [];
	const waiting: ((line: string) => void)[] = [];
	const host = createHost({
		input,
		write: (line: string) => {
			const l = line.trimEnd();
			const w = waiting.shift();
			if (w) w(l);
			else out.push(l);
		},
		name: 'test',
		log: () => {}
	});
	const send = (frame: unknown) => input.write(JSON.stringify(frame) + '\n');
	const next = (): Promise<any> =>
		new Promise((resolve) => {
			const l = out.shift();
			if (l !== undefined) resolve(JSON.parse(l));
			else waiting.push((x) => resolve(JSON.parse(x)));
		});
	return { input, host, send, next };
}

const info = { type: 'info', host: { callbacks: 1 } };

describe('the JSON lines loop', () => {
	it('answers the info frame with the plugin info and its shortname', async () => {
		const t = harness();
		const done = t.host.run({ info: { type: 'hook', version: '1.0.0' } }, {}, 'montada_x');
		t.send(info);
		expect(await t.next()).toEqual({ type: 'hook', version: '1.0.0', shortname: 'montada_x' });
		t.input.end();
		await done;
	});

	it('runs callbacks inside a hook exchange, in order, then sends the reply', async () => {
		const t = harness();
		const plugin = {
			info: { type: 'hook' },
			async hook(e: any) {
				const [a, b] = await Promise.all([
					t.host.callback('load_entry', { n: 1 }),
					t.host.callback('load_user', { n: 2 })
				]);
				return { status: 'ok', seen: [e.shortname, a, b] };
			}
		};
		const done = t.host.run(plugin, {}, 'p');
		t.send(info);
		await t.next();
		t.send({ type: 'hook', event: { shortname: 'e1' } });
		const c1 = await t.next();
		expect(c1).toMatchObject({ type: 'callback', id: 1, op: 'load_entry', args: { n: 1 } });
		t.send({ type: 'callback_result', id: 1, ok: true, result: 'A' });
		const c2 = await t.next();
		expect(c2).toMatchObject({ type: 'callback', id: 2, op: 'load_user' });
		t.send({ type: 'callback_result', id: 2, ok: true, result: 'B' });
		expect(await t.next()).toEqual({ status: 'ok', seen: ['e1', 'A', 'B'] });
		t.input.end();
		await done;
	});

	it('refuses callbacks outside an exchange and without host callbacks', async () => {
		const t = harness();
		await expect(t.host.callback('load_entry')).rejects.toThrow(/dmart offers no callbacks/);
		const done = t.host.run({ info: { type: 'hook' } }, {}, 'p');
		t.send(info);
		await t.next();
		await expect(t.host.callback('load_entry')).rejects.toThrow(/outside an exchange/);
		t.input.end();
		await done;
	});

	it('stops at the callback limit of one exchange', async () => {
		const t = harness();
		let refused: unknown = null;
		const plugin = {
			info: { type: 'hook' },
			async hook() {
				const all = [];
				for (let i = 0; i <= CALLBACK_LIMIT; i++)
					all.push(t.host.callback('load_entry').catch((e: Error) => (refused = e.message)));
				await Promise.all(all);
				return { status: 'ok' };
			}
		};
		const done = t.host.run(plugin, {}, 'p');
		t.send(info);
		await t.next();
		t.send({ type: 'hook', event: {} });
		for (let i = 1; i <= CALLBACK_LIMIT; i++) {
			const c = await t.next();
			expect(c.id).toBe(i);
			t.send({ type: 'callback_result', id: i, ok: true, result: null });
		}
		expect(await t.next()).toEqual({ status: 'ok' });
		expect(refused).toMatch(/callback limit/);
		t.input.end();
		await done;
	});

	it('answers a throwing handler with an error, or with the plugin’s own failure reply', async () => {
		const t = harness();
		const boom = async () => {
			throw new Error('boom');
		};
		const done = t.host.run({ info: { type: 'hook' }, hook: boom }, {}, 'p');
		t.send(info);
		await t.next();
		t.send({ type: 'hook', event: {} });
		expect(await t.next()).toEqual({ status: 'error', message: 'boom' });
		t.input.end();
		await done;

		const u = harness();
		const done2 = u.host.run(
			{ info: { type: 'hook' }, hook: boom, failed: () => ({ status: 'ok' }) },
			{},
			'p'
		);
		u.send(info);
		await u.next();
		u.send({ type: 'hook', event: {} });
		expect(await u.next()).toEqual({ status: 'ok' });
		u.input.end();
		await done2;
	});

	it('rejects a callback dmart refuses, and answers unknown frames and bad JSON', async () => {
		const t = harness();
		let refused = '';
		const plugin = {
			info: { type: 'hook' },
			async hook() {
				await t.host.callback('nope').catch((e: Error) => (refused = e.message));
				return { status: 'ok' };
			}
		};
		const done = t.host.run(plugin, {}, 'p');
		t.send(info);
		await t.next();
		t.input.write('not json\n');
		expect(await t.next()).toEqual({ status: 'error', message: 'bad json' });
		t.send({ type: 'request', request: {} });
		expect((await t.next()).status).toBe('error');
		t.send({ type: 'hook', event: {} });
		await t.next();
		t.send({ type: 'callback_result', id: 1, ok: false, error: 'unknown op' });
		expect(await t.next()).toEqual({ status: 'ok' });
		expect(refused).toMatch(/unknown op/);
		t.input.end();
		await done;
	});
});
