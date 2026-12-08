import {DatabaseSync, type SQLInputValue} from 'node:sqlite'
import {
    ConflictError,
    type DrawRecord,
    type GroupAggregate,
    type GroupRecord,
    type PairingRecord,
    type PersonRecord,
    type RevealResult,
    type SessionRecord,
    type Store,
} from './store.ts'

// The store in SQLite, through Node's own node:sqlite: one file, on a Fly
// volume in production, copied continuously to object storage by Litestream
// (litestream.yml). Nothing to install, nothing to pay for per request, and
// the file is the whole of the data, so it goes wherever a file can.
//
//   groups     one row a group: its rules as JSON
//   people     keyed (group_id, id)
//   draws      keyed (group_id, id): participant_ids and budget as JSON
//   pairings   keyed (group_id, draw_id, giver_id): receiver_ids as JSON
//   sessions   admin sessions, deleted by purgeExpired once expired
//   counters   rate limit counters, likewise
//
// node:sqlite is synchronous, and Node runs one thing at a time, so a
// check and the write that depends on it, done together with no await
// between them, can't be interleaved with another request's. Each
// multi-row write is a transaction anyway, so it's all or nothing.

const schema = [
    // 1: the lot
    `
    CREATE TABLE groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        admin_password_hash TEXT NOT NULL,
        organiser_id TEXT,
        rules TEXT NOT NULL,
        created_at TEXT NOT NULL,
        failed_logins INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT
    ) STRICT;
    CREATE TABLE people (
        group_id TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        active INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (group_id, id)
    ) STRICT;
    CREATE TABLE draws (
        group_id TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        participant_ids TEXT NOT NULL,
        gifts_each INTEGER NOT NULL,
        results_visible_from TEXT,
        created_at TEXT NOT NULL,
        drawn_at TEXT,
        budget TEXT,
        gift_day TEXT,
        message TEXT,
        PRIMARY KEY (group_id, id)
    ) STRICT;
    CREATE TABLE pairings (
        group_id TEXT NOT NULL,
        draw_id TEXT NOT NULL,
        giver_id TEXT NOT NULL,
        receiver_ids TEXT NOT NULL,
        revealed_at TEXT,
        device_hash TEXT,
        changed_at TEXT,
        PRIMARY KEY (group_id, draw_id, giver_id)
    ) STRICT;
    CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        expires_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX sessions_expiry ON sessions (expires_at);
    CREATE TABLE counters (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        expires_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX counters_expiry ON counters (expires_at);
    `,
]

type Row = Record<string, SQLInputValue>

// How a record's fields are kept: the column, and whether as JSON or a 0/1.
type Column = {column: string, kind?: 'json' | 'boolean'}
const groupColumns: Record<string, Column> = {
    name: {column: 'name'},
    organiserId: {column: 'organiser_id'},
    rules: {column: 'rules', kind: 'json'},
    failedLogins: {column: 'failed_logins'},
    lockedUntil: {column: 'locked_until'},
}
const personColumns: Record<string, Column> = {
    name: {column: 'name'},
    active: {column: 'active', kind: 'boolean'},
}
const drawColumns: Record<string, Column> = {
    name: {column: 'name'},
    participantIds: {column: 'participant_ids', kind: 'json'},
    giftsEach: {column: 'gifts_each'},
    resultsVisibleFrom: {column: 'results_visible_from'},
    budget: {column: 'budget', kind: 'json'},
    giftDay: {column: 'gift_day'},
    message: {column: 'message'},
}

function toColumn(value: unknown, kind?: Column['kind']): SQLInputValue {
    if (value === null || value === undefined) return null
    if (kind === 'json') return JSON.stringify(value)
    if (kind === 'boolean') return value ? 1 : 0
    return value as SQLInputValue
}

const json = <T>(value: unknown): T => JSON.parse(value as string) as T
const orNull = <T>(value: unknown) => (value ?? null) as T | null

const groupFrom = (row: Row): GroupRecord => ({
    id: row.id as string,
    name: row.name as string,
    adminPasswordHash: row.admin_password_hash as string,
    organiserId: orNull(row.organiser_id),
    rules: json(row.rules),
    createdAt: row.created_at as string,
    failedLogins: Number(row.failed_logins),
    lockedUntil: orNull(row.locked_until),
})

const personFrom = (row: Row): PersonRecord => ({
    id: row.id as string,
    name: row.name as string,
    active: row.active === 1,
    createdAt: row.created_at as string,
})

const drawFrom = (row: Row): DrawRecord => ({
    id: row.id as string,
    name: row.name as string,
    status: row.status as DrawRecord['status'],
    participantIds: json(row.participant_ids),
    giftsEach: Number(row.gifts_each),
    resultsVisibleFrom: orNull(row.results_visible_from),
    createdAt: row.created_at as string,
    drawnAt: orNull(row.drawn_at),
    budget: row.budget === null ? null : json(row.budget),
    giftDay: orNull(row.gift_day),
    message: orNull(row.message),
})

const pairingFrom = (row: Row): PairingRecord => ({
    drawId: row.draw_id as string,
    giverId: row.giver_id as string,
    receiverIds: json(row.receiver_ids),
    revealedAt: orNull(row.revealed_at),
    deviceHash: orNull(row.device_hash),
    changedAt: orNull(row.changed_at),
})

const isConstraintError = (error: unknown) =>
    error instanceof Error && (error as {code?: string}).code === 'ERR_SQLITE_ERROR' && /constraint failed/i.test(error.message)

export class SqliteStore implements Store {
    private readonly db: DatabaseSync

    // A path, or ':memory:' for the tests.
    constructor(path: string) {
        this.db = new DatabaseSync(path)
        // WAL, which Litestream needs, and lets reads go on during a write;
        // a wait rather than an error while Litestream checkpoints
        this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL')
        this.migrate()
    }

    close() {
        this.db.close()
    }

    private migrate() {
        const {user_version: version} = this.db.prepare('PRAGMA user_version').get() as {user_version: number}
        this.transaction(() => {
            for (let next = version; next < schema.length; next++) {
                this.db.exec(schema[next])
            }
            this.db.exec(`PRAGMA user_version = ${schema.length}`)
        })
    }

    // Runs fn in a transaction, committed if it returns and rolled back if
    // it throws. (IMMEDIATE: it takes the write lock at once, so it never
    // has to give up halfway because Litestream got there first.)
    private transaction<T>(fn: () => T): T {
        this.db.exec('BEGIN IMMEDIATE')
        try {
            const result = fn()
            this.db.exec('COMMIT')
            return result
        } catch (error) {
            this.db.exec('ROLLBACK')
            throw error
        }
    }

    private run(sql: string, ...params: SQLInputValue[]) {
        return this.db.prepare(sql).run(...params)
    }

    private get(sql: string, ...params: SQLInputValue[]) {
        return this.db.prepare(sql).get(...params) as Row | undefined
    }

    private all(sql: string, ...params: SQLInputValue[]) {
        return this.db.prepare(sql).all(...params) as Row[]
    }

    // An UPDATE of the fields given (undefined meaning "leave as is"), the
    // row picked by where; ConflictError if there's no such row.
    private update(table: string, columns: Record<string, Column>, patch: Record<string, unknown>,
        where: string, whereParams: SQLInputValue[]) {
        const fields = Object.entries(patch).filter(([field, value]) => value !== undefined && columns[field])
        if (!fields.length) {
            if (!this.get(`SELECT 1 FROM ${table} WHERE ${where}`, ...whereParams)) throw new ConflictError(`nothing in ${table} to update`)
            return
        }
        const sets = fields.map(([field]) => `${columns[field].column} = ?`).join(', ')
        const values = fields.map(([field, value]) => toColumn(value, columns[field].kind))
        const {changes} = this.run(`UPDATE ${table} SET ${sets} WHERE ${where}`, ...values, ...whereParams)
        if (!changes) throw new ConflictError(`nothing in ${table} to update`)
    }

    private insertGroup(group: GroupRecord) {
        this.run(`INSERT INTO groups (id, name, admin_password_hash, organiser_id, rules, created_at, failed_logins, locked_until)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        group.id, group.name, group.adminPasswordHash, group.organiserId, JSON.stringify(group.rules), group.createdAt,
        group.failedLogins, group.lockedUntil)
    }

    private insertPerson(groupId: string, person: PersonRecord) {
        this.run('INSERT INTO people (group_id, id, name, active, created_at) VALUES (?, ?, ?, ?, ?)',
            groupId, person.id, person.name, person.active ? 1 : 0, person.createdAt)
    }

    private insertDraw(groupId: string, draw: DrawRecord) {
        this.run(`INSERT INTO draws (group_id, id, name, status, participant_ids, gifts_each, results_visible_from, created_at,
                drawn_at, budget, gift_day, message)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        groupId, draw.id, draw.name, draw.status, JSON.stringify(draw.participantIds), draw.giftsEach, draw.resultsVisibleFrom,
        draw.createdAt, draw.drawnAt, toColumn(draw.budget, 'json'), draw.giftDay, draw.message)
    }

    private insertPairing(groupId: string, pairing: PairingRecord) {
        this.run(`INSERT INTO pairings (group_id, draw_id, giver_id, receiver_ids, revealed_at, device_hash, changed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
        groupId, pairing.drawId, pairing.giverId, JSON.stringify(pairing.receiverIds), pairing.revealedAt, pairing.deviceHash,
        pairing.changedAt)
    }

    // A constraint failing (a primary key taken) as a ConflictError.
    private conflictOnConstraint<T>(fn: () => T): T {
        try {
            return fn()
        } catch (error) {
            if (isConstraintError(error)) throw new ConflictError((error as Error).message)
            throw error
        }
    }

    private drawStatus(groupId: string, drawId: string) {
        return this.get('SELECT status FROM draws WHERE group_id = ? AND id = ?', groupId, drawId)?.status as DrawRecord['status'] | undefined
    }

    private anyRevealed(groupId: string, drawId: string) {
        return !!this.get('SELECT 1 FROM pairings WHERE group_id = ? AND draw_id = ? AND revealed_at IS NOT NULL', groupId, drawId)
    }

    async getGroup(groupId: string): Promise<GroupAggregate | null> {
        const row = this.get('SELECT * FROM groups WHERE id = ?', groupId)
        if (!row) return null
        return {
            group: groupFrom(row),
            people: this.all('SELECT * FROM people WHERE group_id = ? ORDER BY rowid', groupId).map(personFrom),
            draws: this.all('SELECT * FROM draws WHERE group_id = ? ORDER BY rowid', groupId).map(drawFrom),
            pairings: this.all('SELECT * FROM pairings WHERE group_id = ? ORDER BY rowid', groupId).map(pairingFrom),
        }
    }

    async createGroup(group: GroupRecord, people: PersonRecord[]) {
        this.conflictOnConstraint(() => this.transaction(() => {
            this.insertGroup(group)
            for (const person of people) this.insertPerson(group.id, person)
        }))
    }

    // A whole group as it is, revealed pairings and all, for bringing data
    // in from elsewhere (import.ts). ConflictError if the id is taken.
    async importGroup({group, people, draws, pairings}: GroupAggregate) {
        this.conflictOnConstraint(() => this.transaction(() => {
            this.insertGroup(group)
            for (const person of people) this.insertPerson(group.id, person)
            for (const draw of draws) this.insertDraw(group.id, draw)
            for (const pairing of pairings) this.insertPairing(group.id, pairing)
        }))
    }

    async updateGroup(groupId: string, patch: Partial<GroupRecord>) {
        this.update('groups', groupColumns, patch, 'id = ?', [groupId])
    }

    async addPerson(groupId: string, person: PersonRecord) {
        this.conflictOnConstraint(() => this.transaction(() => {
            if (!this.get('SELECT 1 FROM groups WHERE id = ?', groupId)) throw new ConflictError(`no group ${groupId}`)
            this.insertPerson(groupId, person)
        }))
    }

    async updatePerson(groupId: string, personId: string, patch: Partial<PersonRecord>) {
        this.update('people', personColumns, patch, 'group_id = ? AND id = ?', [groupId, personId])
    }

    async createDraw(groupId: string, draw: DrawRecord) {
        this.conflictOnConstraint(() => this.transaction(() => {
            if (!this.get('SELECT 1 FROM groups WHERE id = ?', groupId)) throw new ConflictError(`no group ${groupId}`)
            this.insertDraw(groupId, draw)
        }))
    }

    async updateDraw(groupId: string, drawId: string, expectedStatus: DrawRecord['status'], patch: Partial<DrawRecord>) {
        this.update('draws', drawColumns, patch, 'group_id = ? AND id = ? AND status = ?', [groupId, drawId, expectedStatus])
    }

    async saveDraw(groupId: string, drawId: string, expectedStatus: DrawRecord['status'], drawnAt: string,
        pairings: {giverId: string, receiverIds: string[]}[]) {
        this.transaction(() => {
            const status = this.drawStatus(groupId, drawId)
            if (status !== expectedStatus) throw new ConflictError(`draw is ${status ?? 'missing'}`)
            if (this.anyRevealed(groupId, drawId)) throw new ConflictError('someone has revealed')
            this.run('DELETE FROM pairings WHERE group_id = ? AND draw_id = ?', groupId, drawId)
            for (const pairing of pairings) {
                this.insertPairing(groupId, {drawId, ...pairing, revealedAt: null, deviceHash: null, changedAt: null})
            }
            this.run("UPDATE draws SET status = 'drawn', drawn_at = ? WHERE group_id = ? AND id = ?", drawnAt, groupId, drawId)
        })
    }

    async undoDraw(groupId: string, drawId: string) {
        this.transaction(() => {
            const status = this.drawStatus(groupId, drawId)
            if (status !== 'drawn') throw new ConflictError(`draw is ${status ?? 'missing'}`)
            if (this.anyRevealed(groupId, drawId)) throw new ConflictError('someone has revealed')
            this.run('DELETE FROM pairings WHERE group_id = ? AND draw_id = ?', groupId, drawId)
            this.run("UPDATE draws SET status = 'pending', drawn_at = NULL WHERE group_id = ? AND id = ?", groupId, drawId)
        })
    }

    async deleteDraw(groupId: string, drawId: string) {
        this.transaction(() => {
            if (!this.drawStatus(groupId, drawId)) throw new ConflictError(`no draw ${drawId}`)
            if (this.anyRevealed(groupId, drawId)) throw new ConflictError('someone has revealed')
            this.run('DELETE FROM pairings WHERE group_id = ? AND draw_id = ?', groupId, drawId)
            this.run('DELETE FROM draws WHERE group_id = ? AND id = ?', groupId, drawId)
        })
    }

    async removeFromDraw(groupId: string, drawId: string, change: Parameters<Store['removeFromDraw']>[2]) {
        this.transaction(() => {
            const draw = this.get('SELECT status, participant_ids FROM draws WHERE group_id = ? AND id = ?', groupId, drawId)
            if (draw?.status !== 'drawn') throw new ConflictError(`draw is ${draw?.status ?? 'missing'}`)
            if (json<string[]>(draw.participant_ids).join() !== change.expectedParticipantIds.join()) {
                throw new ConflictError('participants have changed')
            }
            for (const update of change.pairings) {
                const pairing = this.get('SELECT revealed_at FROM pairings WHERE group_id = ? AND draw_id = ? AND giver_id = ?',
                    groupId, drawId, update.giverId)
                if (!pairing) throw new ConflictError(`no pairing for ${update.giverId}`)
                if (pairing.revealed_at !== update.revealedAt) throw new ConflictError(`${update.giverId}'s has been revealed or reset`)
                this.run(`UPDATE pairings SET receiver_ids = ?${update.changed ? ', changed_at = ?' : ''}
                    WHERE group_id = ? AND draw_id = ? AND giver_id = ?`,
                JSON.stringify(update.receiverIds), ...(update.changed ? [change.now] : []), groupId, drawId, update.giverId)
            }
            this.run('DELETE FROM pairings WHERE group_id = ? AND draw_id = ? AND giver_id = ?', groupId, drawId, change.personId)
            this.run('UPDATE draws SET participant_ids = ? WHERE group_id = ? AND id = ?',
                JSON.stringify(change.participantIds), groupId, drawId)
        })
    }

    async reveal(groupId: string, drawId: string, giverId: string, deviceHash: string, now: string): Promise<RevealResult> {
        return this.transaction(() => {
            const where = 'group_id = ? AND draw_id = ? AND giver_id = ?'
            const row = this.get(`SELECT * FROM pairings WHERE ${where}`, groupId, drawId, giverId)
            if (!row) return {outcome: 'missing'}
            const pairing = pairingFrom(row)
            if (pairing.revealedAt && pairing.deviceHash !== deviceHash) return {outcome: 'elsewhere'}
            if (!pairing.revealedAt) {
                this.run(`UPDATE pairings SET revealed_at = ?, device_hash = ? WHERE ${where}`, now, deviceHash, groupId, drawId, giverId)
                Object.assign(pairing, {revealedAt: now, deviceHash})
            }
            return {outcome: 'revealed', pairing}
        })
    }

    async resetReveal(groupId: string, drawId: string, giverId: string) {
        const {changes} = this.run(`UPDATE pairings SET revealed_at = NULL, device_hash = NULL, changed_at = NULL
            WHERE group_id = ? AND draw_id = ? AND giver_id = ?`, groupId, drawId, giverId)
        if (!changes) throw new ConflictError(`no pairing for ${giverId}`)
    }

    async putSession(session: SessionRecord) {
        this.run(`INSERT INTO sessions (token_hash, group_id, expires_at) VALUES (?, ?, ?)
            ON CONFLICT (token_hash) DO UPDATE SET group_id = excluded.group_id, expires_at = excluded.expires_at`,
        session.tokenHash, session.groupId, session.expiresAt)
    }

    async getSession(tokenHash: string): Promise<SessionRecord | null> {
        const row = this.get('SELECT * FROM sessions WHERE token_hash = ?', tokenHash)
        return row ? {tokenHash, groupId: row.group_id as string, expiresAt: row.expires_at as string} : null
    }

    async deleteSession(tokenHash: string) {
        this.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash)
    }

    async increment(key: string, expiresAt: Date) {
        const row = this.get(`INSERT INTO counters (key, count, expires_at) VALUES (?, 1, ?)
            ON CONFLICT (key) DO UPDATE SET count = count + 1
            RETURNING count`, key, expiresAt.toISOString())
        return Number(row!.count)
    }

    // How many of each it holds, to check an import by.
    counts() {
        const count = (table: string) => Number(this.get(`SELECT count(*) AS n FROM ${table}`)!.n)
        return {groups: count('groups'), people: count('people'), draws: count('draws'), pairings: count('pairings')}
    }

    // Deletes sessions and counters that expired before now, as DynamoDB's
    // TTL did. (Only housekeeping: an expired session is refused anyway, and
    // a counter's time window is in its key.)
    purgeExpired(now: Date) {
        const at = now.toISOString()
        this.transaction(() => {
            this.run('DELETE FROM sessions WHERE expires_at < ?', at)
            this.run('DELETE FROM counters WHERE expires_at < ?', at)
        })
    }
}
