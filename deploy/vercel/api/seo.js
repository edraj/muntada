// Vercel Serverless Function adapter for Montada SEO (Node 22 runtime).
// Reuses the zero-dependency runtime in scripts/seo/runtime.mjs.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSeoRuntime } from '../../scripts/seo/runtime.mjs';

const runtime = createSeoRuntime({
	dmartUrl: (process.env.DMART_URL || 'http://127.0.0.1:8383').trim(),
	space: (process.env.SPACE || 'montada').trim(),
	publicUrl: (process.env.PUBLIC_URL || '').trim() || null,
	publicDmartUrl: (process.env.PUBLIC_DMART_URL || '/api').trim(),
	getIndexHtml: () => readFile(join(process.cwd(), 'build', 'index.html'), 'utf8')
});

/**
 * @param {import('node:http').IncomingMessage & { query?: Record<string, string | string[]> }} req
 * @param {import('node:http').ServerResponse} res
 */
export default async function handler(req, res) {
	const method = (req.method || 'GET').toUpperCase();
	if (method !== 'GET' && method !== 'HEAD') {
		res.statusCode = 405;
		res.setHeader('allow', 'GET, HEAD');
		res.end('Method Not Allowed');
		return;
	}
	const proto = String(req.headers['x-forwarded-proto'] || 'https')
		.split(',')[0]
		.trim();
	const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost')
		.split(',')[0]
		.trim();
	const raw = new URL(req.url || '/', `${proto}://${host}`);
	const targetPath = raw.searchParams.get('path') || '/';
	raw.searchParams.delete('path');
	const target = new URL(targetPath.startsWith('/') ? targetPath : `/${targetPath}`, raw.origin);
	for (const [k, v] of raw.searchParams) target.searchParams.append(k, v);

	const out = await runtime.handleRequest(target);
	res.writeHead(out.status, out.headers);
	res.end(method === 'HEAD' ? undefined : out.body);
}
