// Runs once before the e2e suite: resets the suite's OWN dmart (never the shared dev one on
// 8383) to an empty database, starts it, and waits until it answers. The returned function is
// the global teardown: it stops that dmart again (set E2E_KEEP_DMART=1 to leave it running).
// dmart runs every plugin in $HOME/.dmart/plugins, so it never gets your own home: plugins
// there (another project's) would hook the suite's data. With E2E_PLUGINS=1 (the plugin-on run,
// playwright.config.ts) it first installs Montada's dmart plugins (plugins/install.sh, for the
// `montada` space) into a home of their own, $MONTADA_DMART_HOME or <tmp>/montada-e2e-dmart-<port>,
// and starts dmart with that HOME. The usual run starts it with an empty home,
// <tmp>/montada-e2e-dmart-<port>-bare (MONTADA_DMART_HOME is not used there: it may hold plugins).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseSecrets, resolveSecretsFile } from '../integration/env';

const SCRIPTS = resolve(import.meta.dirname, '../../dev');
const INSTALL_PLUGINS = resolve(import.meta.dirname, '../../plugins/install.sh');

function run(script: string, args: string[], env: NodeJS.ProcessEnv): void {
	// stdin ignored and dmart's own output redirected to its log by the script, so this
	// returns once the script exits even though dmart keeps running in the background.
	const r = spawnSync(script.startsWith('/') ? script : join(SCRIPTS, script), args, {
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

	const scriptEnv: NodeJS.ProcessEnv = { MONTADA_DEV_DIR: devDir, MONTADA_DMART_ENV: envFile };
	if (process.env.E2E_PLUGINS) {
		const home = process.env.MONTADA_DMART_HOME ?? join(tmpdir(), `montada-e2e-dmart-${port}`);
		run(
			INSTALL_PLUGINS,
			[
				'--home',
				home,
				'--space',
				'montada',
				'--dmart-url',
				`http://127.0.0.1:${port}`,
				// the push spec's stand-in push service listens on 127.0.0.1
				'--push-hosts',
				'127.0.0.1',
				// and the link previews spec's stand-in site (a test's allowance only: montada_api
				// refuses every address that is not public otherwise)
				'--preview-hosts',
				'127.0.0.1'
			],
			{}
		);
		scriptEnv.MONTADA_DMART_HOME = home;
		// for a spec that installs a plugin needing the forum first (scheduled.spec.ts: the jobs
		// account's password, once the setup spec has made the account) and restarts dmart
		process.env.E2E_DMART_HOME = home;
		process.env.E2E_DMART_ENV = envFile;
		process.env.E2E_DEV_DIR = devDir;
	} else {
		const home = join(tmpdir(), `montada-e2e-dmart-${port}-bare`);
		const plugins = join(home, '.dmart', 'plugins');
		mkdirSync(home, { recursive: true });
		// nothing installs here; if something did, say so rather than run (or delete) it
		if (existsSync(plugins) && readdirSync(plugins).length) {
			throw new Error(`${plugins} must be empty: the run without plugins starts dmart from it`);
		}
		scriptEnv.MONTADA_DMART_HOME = home;
	}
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
