#!/usr/bin/env bash
# Installs Montada's dmart plugins (plugins/montada) for one forum into the plugins folder of the
# account dmart runs as, <home>/.dmart/plugins. dmart loads plugins only when it starts, so
# restart it afterwards. Safe to run again (after a pull, or once "Update forum" has made an
# account a plugin needs): it rewrites each plugin's folder and keeps what was made once. Each
# folder is written whole beside the live one, then swapped in, even while dmart runs.
#
#   plugins/install.sh --home <dmart's HOME> --space <forum space> --dmart-url <url>
#                      [--dmart-bin <dmart>] [--backend-env <config.env>] [--origin <url>]
#                      [--node <node>] [--only <plugin>[,<plugin>…]] [--push-hosts <host>,…]
#                      [--preview-hosts <host>,…] [--seo-invalidate-url <url>]
#                      [--seo-invalidate-secret <secret>] [--indexnow-url <url>]
#
#   --home         $HOME of the account dmart runs as (its plugins are in <home>/.dmart/plugins)
#   --space        the forum's dmart space (montada)
#   --dmart-url    where the plugins reach dmart's API from that host (http://127.0.0.1:<port>)
#   --dmart-bin    dmart's binary and --backend-env its config.env: used by `dmart passwd` for a
#                  plugin that signs in with a password of its own (montada_jobs)
#   --origin       the forum's public address (https://forum.example.com); phone notifications
#                  name it to the push services (Apple's refuse a sender without one)
#   --node         the node (22 or later) that runs the plugins; default: the one running this
#   --only         install only these plugins
#   --push-hosts   hosts montada_push may send to besides the browsers' push services (a test's
#                  stand-in push service on 127.0.0.1); never needed in production
#   --preview-hosts hosts montada_api may fetch link previews from although they are not public
#                  (a test's stand-in site on 127.0.0.1); never in production
#   --seo-invalidate-url montada-serve `/_seo/invalidate` URL for instant SEO cache busting
#   --seo-invalidate-secret shared secret sent in `x-seo-secret` to `/_seo/invalidate`
#   --indexnow-url override IndexNow endpoint (tests only)
#
# Examples:
#   dev, with dev/start-dmart.sh's MONTADA_DMART_HOME:
#     plugins/install.sh --home /tmp/montada-dmart-home --space montada \
#       --dmart-url http://127.0.0.1:8383
#   a systemd dmart run as root with HOME=/var/lib/dmart:
#     sudo plugins/install.sh --home /var/lib/dmart --space montada \
#       --dmart-url http://127.0.0.1:8282 --dmart-bin /opt/dmart/bin/dmart \
#       --backend-env /etc/dmart/config.env --node /usr/bin/node
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
node_bin="node"
args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
	case "${args[$i]}" in
		-h | --help)
			sed -n '2,34p' "$0"
			exit 0
			;;
		--node)
			node_bin="${args[$((i + 1))]:-node}"
			;;
		--node=*)
			node_bin="${args[$i]#--node=}"
			;;
	esac
done
node_path="$(command -v "$node_bin" || true)"
[ -n "$node_path" ] || {
	echo "no node to run the plugins with (Node 22 or later): install it, or pass --node" >&2
	exit 1
}
major="$("$node_path" -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 22 ]; then
	echo "the plugins need Node 22 or later ($node_path is $("$node_path" --version))" >&2
	exit 1
fi
# the plugins' first line names this node as found on PATH (/usr/bin/node), not the file it
# links to, so they keep working when the system's Node is upgraded (the last --node wins)
exec "$node_path" "$here/montada/install.mjs" "$@" --node "$node_path"
