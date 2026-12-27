#!/bin/sh
# One address for the pages and the API, as Coreloom Hub gives it: with API_UPSTREAM, nginx also
# answers for the API, under /api and /auth. Without it, the API has an address of its own.
set -eu

out=/etc/nginx/api-proxy.conf
: >"$out"
[ -n "${API_UPSTREAM:-}" ] || exit 0

cat >"$out" <<EOF
location /api/ {
    proxy_pass ${API_UPSTREAM}/;
    include /etc/nginx/api-proxy-settings.conf;
}
# Coreloom Auth sends people back to this address, whatever the prefix of the API.
location /auth/ {
    proxy_pass ${API_UPSTREAM}/auth/;
    include /etc/nginx/api-proxy-settings.conf;
}
EOF
echo "40-render-api-proxy: /api and /auth lead to ${API_UPSTREAM}"
