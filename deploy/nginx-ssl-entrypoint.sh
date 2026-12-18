#!/bin/sh
# Runs before nginx starts (mounted into /docker-entrypoint.d/).
# Picks the SSL config once the certificate exists, otherwise HTTP-only;
# in the background switches to SSL and reloads nginx after issuance/renewal.
set -e

TREE_HOST="${TREE_HOST:-185.149.146.91.sslip.io}"
CERT="/etc/letsencrypt/live/${TREE_HOST}/fullchain.pem"
STAMP="/tmp/tree-cert.stamp"

apply_ssl() {
    sed "s/__TREE_HOST__/${TREE_HOST}/g" /templates/nginx-ssl.conf > /etc/nginx/conf.d/default.conf
    touch "$STAMP"
}

if [ -f "$CERT" ]; then
    apply_ssl
else
    cp /templates/nginx-http.conf /etc/nginx/conf.d/default.conf
fi

(
    while true; do
        sleep 30
        if [ -f "$CERT" ]; then
            if [ ! -f "$STAMP" ] || [ -n "$(find "$CERT" -newer "$STAMP" 2>/dev/null)" ]; then
                apply_ssl
                nginx -s reload 2>/dev/null || true
            fi
        fi
    done
) &
