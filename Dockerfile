# The site and API as one Node server, for Fly.io (fly.toml), under
# Litestream, which keeps a copy of its SQLite database in object storage.
# It takes what npm run build has already made, so it's exactly what CI
# tested:
#
#   dist/                  the site
#   dist-server/server.mjs the server (src/api/server.ts)
#   dist-server/import.mjs the one-off import from DynamoDB (docs/fly.md)
#
# so there's no npm install here, and nothing in node_modules to ship. (Not
# Alpine: Litestream's binary is built against glibc.)
FROM litestream/litestream:0.5.18 AS litestream

FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps \
    PORT=8080

COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream

WORKDIR /app
COPY litestream.yml scripts/start.sh ./
COPY dist/ dist/
COPY dist-server/ dist-server/

EXPOSE 8080
# (as root, only to give the volume to the node user: start.sh)
CMD ["/app/start.sh"]
