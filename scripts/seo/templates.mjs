// @ts-check
/**
 * Hosting configuration templates shared by the Admin › Settings Hosting Config Generator card
 * and `npm run seo:config` (scripts/seo/seo-config.mjs). Pure zero-dependency JS.
 * Supports: Docker Compose (montada-serve, recommended), nginx (proxy + static snapshot),
 * Caddy, Apache, Cloudflare Pages, Vercel, and Netlify.
 */

/** @typedef {'docker' | 'nginx' | 'caddy' | 'apache' | 'cloudflare' | 'vercel' | 'netlify'} HostingTarget */

/** @type {readonly HostingTarget[]} */
export const HOSTING_TARGETS = Object.freeze([
	'docker',
	'nginx',
	'caddy',
	'apache',
	'cloudflare',
	'vercel',
	'netlify'
]);

/**
 * @typedef {object} HostingParams
 * @property {string} origin e.g. https://forum.example.com
 * @property {string} dmartUrl e.g. http://127.0.0.1:8383 or https://api.forum.example.com
 * @property {string} space e.g. montada
 * @property {string} [publicDmartUrl] browser-facing DMART URL (defaults to `/api` or dmartUrl)
 * @property {number} [port] montada-serve port (default 3000)
 */

/** @param {string} raw */
function hostOf(raw) {
	try {
		return new URL(raw).host;
	} catch {
		return 'forum.example.com';
	}
}

/**
 * Generates a ready-to-paste hosting configuration for `target`.
 * @param {HostingTarget} target
 * @param {HostingParams} p
 * @returns {{ filename: string, language: string, content: string }}
 */
export function renderHostingConfig(target, p) {
	const origin = (p.origin || 'https://forum.example.com').replace(/\/+$/, '');
	const host = hostOf(origin);
	const space = p.space || 'montada';
	const dmartUrl = (p.dmartUrl || 'http://127.0.0.1:8383').replace(/\/+$/, '');
	const publicDmart = (p.publicDmartUrl || '/api').replace(/\/+$/, '');
	const port = p.port ?? 3000;

	switch (target) {
		case 'docker':
			return {
				filename: 'docker-compose.seo.yml',
				language: 'yaml',
				content: `# Recommended: montada-serve (on-demand cached SEO HTML, real 404/301, dynamic sitemap/robots/RSS/IndexNow)
services:
  montada:
    build:
      context: .
      dockerfile: Dockerfile
    restart: unless-stopped
    ports:
      - "127.0.0.1:${port}:${port}"
    environment:
      PORT: "${port}"
      PUBLIC_URL: "${origin}"
      DMART_URL: "${dmartUrl}"
      PUBLIC_DMART_URL: "${publicDmart}"
      SPACE: "${space}"
      TZ: "Etc/UTC"
      # Optional: shared secret for montada_seo instant cache invalidation
      # SEO_INVALIDATE_SECRET: "change-me-random-hex"
`
			};

		case 'nginx':
			return {
				filename: 'nginx-montada.conf',
				language: 'nginx',
				content: `# Option A (Recommended): Reverse proxy to montada-serve on 127.0.0.1:${port}
# Set PUBLIC_URL=${origin}, DMART_URL=${dmartUrl}, SPACE=${space}
map $uri $dmart_payload_csp {
    ~^/api/(public|managed)/payload/ "sandbox";
    default "";
}

server {
    listen 443 ssl http2;
    server_name ${host};

    # Proxy DMART API (if hosted on the same domain)
    location /api/ {
        proxy_pass ${dmartUrl}/;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        add_header Content-Security-Policy $dmart_payload_csp always;
    }

    # montada-serve's cache invalidation is for the montada_seo plugin only, never from outside
    location = /_seo/invalidate {
        return 404;
    }

    # Proxy all forum traffic to montada-serve (handles static assets, SEO HTML, 404/301, sitemap, robots, RSS, IndexNow)
    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# ---------------------------------------------------------------------------
# Option B (Pure Static Snapshot Mode — scripts/seo/generate.mjs):
# Add this map inside your http {} block to serve paginated ?page=N snapshots:
#
# map $arg_page $seo_page {
#     "~^([2-9]|[1-9][0-9]+)$" "page-$1/";
#     default "";
# }
#
# And inside server {}:
# location / {
#     root /usr/share/nginx/seo/current;
#     add_header Cache-Control "no-cache";
#     try_files $uri/\${seo_page}index.html @app;
# }
# location @app {
#     root /usr/share/nginx/html;
#     add_header Cache-Control "no-cache";
#     try_files $uri $uri/ /index.html;
# }
# location = /sitemap.xml { root /usr/share/nginx/seo/current; try_files $uri =404; }
# location ~ ^/sitemaps/[a-z0-9-]+\\.xml$ { root /usr/share/nginx/seo/current; try_files $uri =404; }
# location = /robots.txt { root /usr/share/nginx/seo/current; try_files $uri @app; }
# location ~ ^/[A-Za-z0-9-]{8,128}\\.txt$ { root /usr/share/nginx/seo/current; try_files $uri =404; }
# location = /feed.xml { root /usr/share/nginx/seo/current; types {} default_type application/rss+xml; charset utf-8; try_files $uri =404; }
# location ~ ^/c/[^/]+/feed\\.xml$ { root /usr/share/nginx/seo/current; types {} default_type application/rss+xml; charset utf-8; try_files $uri =404; }
`
			};

		case 'caddy':
			return {
				filename: 'Caddyfile',
				language: 'caddy',
				content: `# Caddy auto-HTTPS in front of montada-serve (127.0.0.1:${port})
${host} {
    # Proxy DMART API (remove if DMART lives on its own domain)
    handle_path /api/* {
        @payload path /public/payload/* /managed/payload/*
        header @payload Content-Security-Policy "sandbox"
        reverse_proxy ${dmartUrl}
    }

    # montada-serve's cache invalidation is for the montada_seo plugin only, never from outside
    handle /_seo/invalidate {
        respond 404
    }

    # Everything else → montada-serve (handles HTML snapshots, 404/301, sitemap, robots, RSS, IndexNow)
    handle {
        reverse_proxy 127.0.0.1:${port}
    }
}

# Pure Static Snapshot Mode (alternative to montada-serve):
# ${host} {
#     @paged query page=^[2-9]|[1-9][0-9]+$
#     handle @paged {
#         root * /srv/montada-seo/current
#         try_files {path}/page-{query.page}/index.html
#         file_server
#     }
#     handle {
#         root * /srv/montada-seo/current
#         try_files {path}/index.html {path} @app
#         file_server
#     }
# }
`
			};

		case 'apache':
			return {
				filename: 'apache-montada.conf',
				language: 'apache',
				content: `# Apache 2.4 reverse proxy in front of montada-serve (127.0.0.1:${port})
# Enable: a2enmod proxy proxy_http headers rewrite ssl
<VirtualHost *:443>
    ServerName ${host}

    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"

    # Proxy DMART API (remove if DMART is on a separate domain)
    ProxyPass /api/ ${dmartUrl}/
    ProxyPassReverse /api/ ${dmartUrl}/
    <LocationMatch "^/api/(public|managed)/payload/">
        Header always set Content-Security-Policy "sandbox"
    </LocationMatch>

    # montada-serve's cache invalidation is for the montada_seo plugin only, never from outside
    <Location "/_seo/invalidate">
        Require all denied
    </Location>

    # Proxy all forum requests to montada-serve
    ProxyPass / http://127.0.0.1:${port}/
    ProxyPassReverse / http://127.0.0.1:${port}/
</VirtualHost>

# Pure Static Snapshot Mode (.htaccess snippet for ?page=N):
# RewriteEngine On
# RewriteCond %{QUERY_STRING} (^|&)page=([2-9]|[1-9][0-9]+)(&|$)
# RewriteCond /srv/montada-seo/current%{REQUEST_URI}/page-%2/index.html -f
# RewriteRule ^(.*)$ /srv/montada-seo/current/$1/page-%2/index.html [L]
`
			};

		case 'cloudflare':
			return {
				filename: 'deploy/cloudflare/wrangler.toml',
				language: 'toml',
				content: `# Cloudflare Pages Functions edge SEO adapter (see deploy/cloudflare/)
name = "montada"
pages_build_output_dir = "build"
compatibility_date = "2026-01-01"

[vars]
PUBLIC_URL = "${origin}"
DMART_URL = "${dmartUrl}"
PUBLIC_DMART_URL = "${publicDmart}"
SPACE = "${space}"
`
			};

		case 'vercel':
			return {
				filename: 'deploy/vercel/vercel.json',
				language: 'json',
				content: JSON.stringify(
					{
						buildCommand: 'npm run build',
						outputDirectory: 'build',
						rewrites: [
							{ source: '/_app/(.*)', destination: '/_app/$1' },
							{ source: '/(.*)', destination: '/api/seo?path=/$1' }
						],
						env: {
							PUBLIC_URL: origin,
							DMART_URL: dmartUrl,
							PUBLIC_DMART_URL: publicDmart,
							SPACE: space
						}
					},
					null,
					2
				)
			};

		case 'netlify':
			return {
				filename: 'deploy/netlify/netlify.toml',
				language: 'toml',
				content: `# Netlify Edge Functions SEO adapter (see deploy/netlify/)
[build]
  command = "npm run build"
  publish = "build"

[build.environment]
  PUBLIC_URL = "${origin}"
  DMART_URL = "${dmartUrl}"
  PUBLIC_DMART_URL = "${publicDmart}"
  SPACE = "${space}"

[[edge_functions]]
  path = "/*"
  function = "seo"
  excludedPath = ["/_app/*", "/favicon*", "/robots-static.txt"]
`
			};
	}
}
