import {createApp} from './app.ts'
import {createLocalServer} from './local-server.ts'
import {DynamoStore} from './store/dynamo.ts'

// The site and the API from one Node server, on the DynamoDB table: how it
// runs on Fly.io (fly.toml, Dockerfile), while the AWS account can't run
// the Lambda or CloudFront. Bundled to dist-server/server.mjs by
// scripts/build-api.ts.
//
//   TABLE_NAME        the DynamoDB table (required)
//   AWS_REGION        its region; credentials as the AWS SDK finds them
//                     (AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY)
//   PORT              default 8080
//   SITE_DIR          the built site, default dist
//   CLIENT_IP_HEADER  where the client's address is, if a proxy in front
//                     sets it (fly-client-ip on Fly); otherwise the
//                     connection's own

const table = process.env.TABLE_NAME
if (!table) throw new Error('TABLE_NAME is not set')
const port = Number(process.env.PORT ?? 8080)

const app = createApp({store: new DynamoStore(table)})
const server = await createLocalServer(app, process.env.SITE_DIR ?? 'dist', {
    clientIpHeader: process.env.CLIENT_IP_HEADER || undefined,
})
// (longer than the proxy in front keeps an idle connection to us, so it's
// never handed one we're just closing)
server.keepAliveTimeout = 75_000
server.listen(port, () => console.log(`Serving the site and the API on :${port}, table ${table}`))

// Fly stops an idle machine with SIGINT: finish what's in flight first.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
        server.close(() => process.exit(0))
        server.closeIdleConnections()
        setTimeout(() => process.exit(0), 5000).unref()
    })
}
