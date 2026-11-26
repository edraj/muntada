// Runs once before the e2e suite: resets the suite's OWN dmart (never the shared dev one on
// 8383) to an empty database, starts it, and waits until it answers. The returned function is
// the global teardown: it stops that dmart again (set E2E_KEEP_DMART=1 to leave it running).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseSecrets, resolveSecretsFile } from '../integration/env';

const SCRIPTS = resolve(import.meta.dirname, '../../dev');

function run(script: string, args: string[], env: NodeJS.ProcessEnv): void {
	// stdin ignored and dmart's own output redirected to its log by the script, so this
	// returns once the script exits even though dmart keeps running in the background.
	const r = spawnSync(join(SCRIPTS, script), args, {
		env: { ...process.env, ...env },
		stdio: ['ignore', 'pipe', 'pipe'],
		encoding: 'utf8',
		timeout: 120_000
	});
	if (r.status !== 0) {
		throw new Error(
			`dev/${script} ${args.join(' ')} failed (${r.status ?? r.signal}):\n${r.stdout}\n${r.stderr}`
		);
	}
}

async function waitFor(url: string, ms: number): Promise<void> {
	const until = Date.now() + ms;
	let last = '';
	while (Date.now() < until) {
		try {
			const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
			if (res.ok) return;
			last = `HTTP ${res.status}`;
		} catch (e) {
			last = String(e);
		}
		await new Promise((r) => setTimeout(r, 500));
	}
	throw new Error(`${url} did not answer within ${ms} ms (${last})`);
}

export default async function globalSetup(): Promise<() => Promise<void>> {
	// The main checkout's dev/ holds the gitignored env files and .secrets.
	const devDir = dirname(resolveSecretsFile());
	const envFile = process.env.MONTADA_DMART_ENV ?? join(devDir, 'dmart-e2e.env');
	if (!existsSync(envFile)) throw new Error(`missing ${envFile} (the e2e dmart's config)`);

	const env = parseSecrets(readFileSync(envFile, 'utf8'));
	const port = env.LISTENING_PORT;
	const db = env.DATABASE_NAME;
	// Never reset the shared dev backend.
	if (!port || !db || port === '8383' || db === 'montada') {
		throw new Error(`${envFile} must name its own port and database (got ${port}, ${db})`);
	}

	const scriptEnv = { MONTADA_DEV_DIR: devDir, MONTADA_DMART_ENV: envFile };
	run('reset.sh', [], scriptEnv);
	const dmartUrl = `http://${process.env.E2E_APP_HOST ?? '127.0.0.1'}:${port}`;
	await waitFor(`${dmartUrl}/public/client-config`, 60_000);

	// Seen by the test workers (they inherit this process's environment).
	process.env.E2E_DMART_URL = dmartUrl;
	// One password for every account the suite registers (a throwaway database).
	process.env.E2E_USER_PASSWORD ??= `E2e-${randomBytes(6).toString('hex')}-Pw1`;

	return async () => {
		if (process.env.E2E_KEEP_DMART) return;
		run('start-dmart.sh', ['--stop'], scriptEnv);
	};
}
