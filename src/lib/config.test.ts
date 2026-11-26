import { describe, it, expect, vi } from 'vitest';

async function fresh() {
	vi.resetModules();
	return await import('./config');
}

const ok = (body: unknown) =>
	(async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;

describe('config', () => {
	it('loadConfig returns the parsed config', async () => {
		const { loadConfig, getConfig } = await fresh();
		const fetchFn = vi.fn(ok({ dmartUrl: 'http://x:8383/', space: 'montada' }));
		const cfg = await loadConfig(fetchFn as unknown as typeof fetch);
		expect(cfg).toEqual({ dmartUrl: 'http://x:8383', space: 'montada' });
		expect(getConfig()).toEqual(cfg);
		expect(fetchFn).toHaveBeenCalledWith('/config.json');
	});

	it('throws when a key is missing', async () => {
		const { loadConfig } = await fresh();
		await expect(loadConfig(ok({ dmartUrl: 'http://x' }))).rejects.toThrow(/space/);
		await expect(loadConfig(ok({ space: 's' }))).rejects.toThrow(/dmartUrl/);
	});

	it('throws on a failed fetch', async () => {
		const { loadConfig } = await fresh();
		const bad = (async () => ({ ok: false, status: 404 })) as unknown as typeof fetch;
		await expect(loadConfig(bad)).rejects.toThrow(/config\.json/);
	});

	it('getConfig before load throws', async () => {
		const { getConfig } = await fresh();
		expect(() => getConfig()).toThrow();
	});
});
