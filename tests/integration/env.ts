import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The dev dmart every integration test (and dev:seed) talks to. */
export const DMART_URL: string = (process.env.DMART_URL ?? 'http://localhost:8383').replace(
	/\/+$/,
	''
);

/** Parallel runs each take their own throwaway space (dropSpace only drops `ittest*`). */
export const SPACE: string = process.env.ITTEST_SPACE ?? 'ittest';

/** The main checkout: the first entry of `git worktree list --porcelain`. */
function mainWorktree(cwd: string): string | null {
	try {
		const out = execFileSync('git', ['worktree', 'list', '--porcelain'], {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		});
		const first = out.split('\n').find((l) => l.startsWith('worktree '));
		return first ? first.slice('worktree '.length).trim() : null;
	} catch {
		return null;
	}
}

/**
 * Where dev/.secrets lives. Order: $MONTADA_SECRETS_FILE, <cwd>/dev/.secrets, then the main
 * worktree's dev/.secrets (worktrees have no copy; the file is gitignored).
 */
export function resolveSecretsFile(cwd: string = process.cwd()): string {
	const fromEnv = process.env.MONTADA_SECRETS_FILE;
	if (fromEnv) {
		if (!existsSync(fromEnv)) throw new Error(`MONTADA_SECRETS_FILE=${fromEnv} does not exist`);
		return fromEnv;
	}
	const local = join(cwd, 'dev', '.secrets');
	if (existsSync(local)) return local;
	const main = mainWorktree(cwd);
	if (main) {
		const shared = join(main, 'dev', '.secrets');
		if (existsSync(shared)) return shared;
	}
	throw new Error(
		'dev/.secrets not found (looked at $MONTADA_SECRETS_FILE, ./dev/.secrets and the main worktree)'
	);
}

/** KEY=VALUE lines; `export ` prefixes, comments and surrounding quotes are tolerated. */
export function parseSecrets(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
		if (!m) continue;
		let v = m[2].trim();
		if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
			v = v.slice(1, -1);
		}
		out[m[1]] = v;
	}
	return out;
}

export function loadDevSecrets(): { adminPassword: string; mockOtp: string; userPassword: string } {
	const file = resolveSecretsFile();
	const s = parseSecrets(readFileSync(file, 'utf8'));
	const need = (k: string): string => {
		const v = s[k];
		if (!v) throw new Error(`${k} is missing from ${file}`);
		return v;
	};
	return {
		adminPassword: need('DMART_ADMIN_PASSWORD'),
		mockOtp: need('DMART_MOCK_OTP'),
		// Written by `npm run dev:seed`; empty until then.
		userPassword: s.DEV_USER_PASSWORD ?? ''
	};
}
