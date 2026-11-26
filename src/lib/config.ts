export interface AppConfig {
	dmartUrl: string;
	space: string;
}

let current: AppConfig | null = null;

export async function loadConfig(fetchFn: typeof fetch = fetch): Promise<AppConfig> {
	const res = await fetchFn('/config.json');
	if (!res.ok) throw new Error(`Failed to load /config.json (HTTP ${res.status})`);
	const raw = (await res.json()) as Record<string, unknown> | null;
	for (const key of ['dmartUrl', 'space'] as const) {
		const v = raw?.[key];
		if (typeof v !== 'string' || v.trim() === '') {
			throw new Error(`config.json is missing required key "${key}"`);
		}
	}
	current = {
		dmartUrl: (raw!.dmartUrl as string).trim().replace(/\/+$/, ''),
		space: (raw!.space as string).trim()
	};
	return current;
}

export function getConfig(): AppConfig {
	if (!current) throw new Error('Config not loaded: call loadConfig() first');
	return current;
}
