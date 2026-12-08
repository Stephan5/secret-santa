import {readFileSync} from 'node:fs'
import {groupsFromScan} from './store/dynamo-export.ts'
import {ConflictError} from './store/store.ts'
import {SqliteStore} from './store/sqlite.ts'

// Brings the old DynamoDB table's groups into the SQLite database, once,
// from the JSON that `aws dynamodb scan` wrote (store/dynamo-export.ts):
//
//   node dist-server/import.mjs <scan.json> [database]
//
// The database defaults to DB_PATH. It's safe to run while the server's
// running, and to run again: a group that's already there is left as it is.
// See docs/fly.md.

const [scanFile, path = process.env.DB_PATH] = process.argv.slice(2)
if (!scanFile || !path) {
    console.error('usage: import <scan.json> [database]   (database defaults to DB_PATH)')
    process.exit(2)
}

const groups = groupsFromScan(JSON.parse(readFileSync(scanFile, 'utf8')))
const store = new SqliteStore(path)
let imported = 0
let skipped = 0
for (const aggregate of groups) {
    try {
        await store.importGroup(aggregate)
        imported++
    } catch (error) {
        if (!(error instanceof ConflictError)) throw error
        console.log(`Skipped ${aggregate.group.id} (${aggregate.group.name}): already there`)
        skipped++
    }
}
const {groups: total, people, draws, pairings} = store.counts()
console.log(`Imported ${imported} groups into ${path}${skipped ? `, skipped ${skipped}` : ''}.`)
console.log(`It now holds ${total} groups, ${people} people, ${draws} draws and ${pairings} pairings.`)
store.close()
