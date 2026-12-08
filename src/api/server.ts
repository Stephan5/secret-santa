import {createApp} from './app.ts'
import {createLocalServer} from './local-server.ts'
import {SqliteStore} from './store/sqlite.ts'

// The site and the API from one Node server, on a SQLite database: how it
// runs on Fly.io (fly.toml, Dockerfile, under Litestream, which copies the
// database to object storage as it changes). Bundled to
// dist-server/server.mjs by scripts/build-api.ts.
//
//   DB_PATH           the SQLite database (required); made if it isn't there
//   PORT              default 8080
//   SITE_DIR          the built site, default dist
//   CLIENT_IP_HEADER  where the client's address is, if a proxy in front
//                     sets it (fly-client-ip on Fly); otherwise the
//                     connection's own

const path = process.env.DB_PATH
if (!path) throw new Error('DB_PATH is not set')
const port = Number(process.env.PORT ?? 8080)

const store = new SqliteStore(path)
// Expired sessions and counters cleared out now and then (the machine's
// stopped when idle, so at each start too)
store.purgeExpired(new Date())
setInterval(() => store.purgeExpired(new Date()), 3_600_000).unref()

const app = createApp({store})
const server = await createLocalServer(app, process.env.SITE_DIR ?? 'dist', {
    clientIpHeader: process.env.CLIENT_IP_HEADER || undefined,
})
// (longer than the proxy in front keeps an idle connection to us, so it's
// never handed one we're just closing)
server.keepAliveTimeout = 75_000
server.listen(port, () => console.log(`Serving the site and the API on :${port}, database ${path}`))

// Fly stops an idle machine with SIGINT (Litestream passing it on): finish
// what's in flight, then close the database so the last of it's written.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
        const exit = () => {
            store.close()
            process.exit(0)
        }
        server.close(exit)
        server.closeIdleConnections()
        setTimeout(exit, 5000).unref()
    })
}
