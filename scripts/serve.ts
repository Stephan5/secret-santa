import {createApp} from '../src/api/app.ts'
import {createLocalServer} from '../src/api/local-server.ts'
import {defaultPasswordCost} from '../src/api/secrets.ts'
import {SqliteStore} from '../src/api/store/sqlite.ts'

// Serves the production build (dist/, from npm run build) and the API, on
// SQLite as in production (in memory, though), on one port: what the
// end-to-end tests run against.
//
//   PORT                 default 4173
//   PASSWORD_COST_LOG_N  scrypt's cost, lowered by the tests to keep quick
//   GROUPS_PER_HOUR      raised by the tests, which all come from one address
const port = Number(process.env.PORT ?? 4173)
const logN = Number(process.env.PASSWORD_COST_LOG_N ?? defaultPasswordCost.logN)
const groupsPerHour = Number(process.env.GROUPS_PER_HOUR ?? 10)

const app = createApp({store: new SqliteStore(':memory:'), passwordCost: {...defaultPasswordCost, logN}, groupsPerHour})
const server = await createLocalServer(app, 'dist')
server.listen(port, () => console.log(`Serving dist/ and the API on http://localhost:${port}`))
