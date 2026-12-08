#!/bin/sh
# The container's entry point on Fly.io (Dockerfile): gets the database back
# from the replica if the volume hasn't got it (a new volume, or a lost
# one), then runs the server under Litestream, which copies every change to
# the replica (litestream.yml). Starts as root only to give the volume to
# the node user, then runs everything as that.
set -eu

for name in DB_PATH LITESTREAM_BUCKET LITESTREAM_ENDPOINT LITESTREAM_ACCESS_KEY_ID LITESTREAM_SECRET_ACCESS_KEY; do
    eval "value=\${$name:-}"
    if [ -z "$value" ]; then
        echo "$name is not set: see docs/fly.md" >&2
        exit 1
    fi
done

chown node:node "$(dirname "$DB_PATH")"
as_node="setpriv --reuid=node --regid=node --init-groups"

$as_node litestream restore -config /app/litestream.yml -if-db-not-exists -if-replica-exists "$DB_PATH"
exec $as_node litestream replicate -config /app/litestream.yml -exec "node dist-server/server.mjs"
