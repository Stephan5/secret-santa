# The site and API as one Node server, for Fly.io (fly.toml). It takes what
# npm run build has already made, so it's exactly what CI tested:
#
#   dist/                  the site
#   dist-server/server.mjs the server (src/api/server.ts), AWS SDK and all
#
# so there's no npm install here, and nothing in node_modules to ship.
FROM node:22-alpine

ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps \
    PORT=8080

WORKDIR /app
COPY dist/ dist/
COPY dist-server/ dist-server/

USER node
EXPOSE 8080
CMD ["node", "dist-server/server.mjs"]
