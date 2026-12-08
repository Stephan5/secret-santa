import type {DrawDetails, DrawStatus, Rules} from '../../shared/api.ts'

// What the API keeps, and the operations on it. There are two
// implementations, SQLite's (sqlite.ts) and an in-memory one for local
// development and tests (memory.ts), held to the same behaviour by the
// tests in store.test.ts, run against both.
//
// Anything that has to hold under concurrent requests (one reveal per
// pairing, no redraw once someone has looked) is a single conditional
// operation here, never a read then a write in the API.

export type GroupRecord = {
    id: string
    name: string
    adminPasswordHash: string
    // One of its people
    organiserId: string | null
    rules: Rules
    createdAt: string
    // Wrong admin passwords in a row, and when the lock they earned ends
    failedLogins: number
    lockedUntil: string | null
}

export type PersonRecord = {
    id: string
    name: string
    active: boolean
    createdAt: string
}

export type DrawRecord = DrawDetails & {
    id: string
    name: string
    status: DrawStatus
    participantIds: string[]
    giftsEach: number
    resultsVisibleFrom: string | null
    createdAt: string
    drawnAt: string | null
}

export type PairingRecord = {
    drawId: string
    giverId: string
    receiverIds: string[]
    revealedAt: string | null
    // A hash of the token of the browser it was revealed in
    deviceHash: string | null
    // When who it's for changed after it was revealed (someone having been
    // taken out of the draw), to tell whoever looks again
    changedAt: string | null
}

export type GroupAggregate = {
    group: GroupRecord
    people: PersonRecord[]
    draws: DrawRecord[]
    pairings: PairingRecord[]
}

export type SessionRecord = {
    tokenHash: string
    groupId: string
    expiresAt: string
}

export type RevealResult =
    | {outcome: 'revealed', pairing: PairingRecord}
    // Already revealed in another browser
    | {outcome: 'elsewhere'}
    | {outcome: 'missing'}

// A conditional operation's condition didn't hold: the thing it expected
// (a draw still pending, a pairing nobody has looked at) had changed.
export class ConflictError extends Error {}

export interface Store {
    getGroup(groupId: string): Promise<GroupAggregate | null>
    // Fails with ConflictError if the id is taken.
    createGroup(group: GroupRecord, people: PersonRecord[]): Promise<void>
    updateGroup(groupId: string, patch: Partial<Pick<GroupRecord, 'name' | 'organiserId' | 'rules' | 'failedLogins' | 'lockedUntil'>>): Promise<void>

    // Fails with ConflictError if the id is taken.
    addPerson(groupId: string, person: PersonRecord): Promise<void>
    updatePerson(groupId: string, personId: string, patch: Partial<Pick<PersonRecord, 'name' | 'active'>>): Promise<void>

    // Fails with ConflictError if the id is taken.
    createDraw(groupId: string, draw: DrawRecord): Promise<void>
    // Fails with ConflictError unless the draw has the expected status.
    updateDraw(groupId: string, drawId: string, expectedStatus: DrawStatus,
        patch: Partial<Pick<DrawRecord, 'name' | 'participantIds' | 'giftsEach' | 'resultsVisibleFrom' | keyof DrawDetails>>): Promise<void>
    // Marks the draw drawn and writes its pairings, all at once, replacing
    // any it had. Fails with ConflictError unless the draw has the expected
    // status and nobody has revealed any pairing it's replacing.
    saveDraw(groupId: string, drawId: string, expectedStatus: DrawStatus, drawnAt: string,
        pairings: {giverId: string, receiverIds: string[]}[]): Promise<void>
    // Puts a drawn draw back to pending, deleting its pairings. Fails with
    // ConflictError unless it's drawn and nobody has revealed.
    undoDraw(groupId: string, drawId: string, giverIds: string[]): Promise<void>
    // Fails with ConflictError if anybody has revealed.
    deleteDraw(groupId: string, drawId: string, giverIds: string[]): Promise<void>
    // Takes someone out of a drawn draw, all at once: the draw left with
    // participantIds, their pairing deleted, and the pairings given
    // rewritten, those `changed` marked changed at `now` (those revealed
    // whose receivers are different, not merely in another order).
    // Fails with ConflictError unless the draw is drawn and has the
    // participants it was read with, and each pairing given is revealed or
    // not as it was read (`revealedAt`, null for not), so nothing's
    // rewritten under someone looking at it.
    removeFromDraw(groupId: string, drawId: string, change: {
        personId: string
        expectedParticipantIds: string[]
        participantIds: string[]
        pairings: {giverId: string, receiverIds: string[], revealedAt: string | null, changed: boolean}[]
        now: string
    }): Promise<void>

    // Reveals a pairing to a browser: the first to ask gets it, and keeps
    // it; any other gets 'elsewhere'.
    reveal(groupId: string, drawId: string, giverId: string, deviceHash: string, now: string): Promise<RevealResult>
    // (forgetting it changed, too: whoever opens it next sees it new)
    resetReveal(groupId: string, drawId: string, giverId: string): Promise<void>

    putSession(session: SessionRecord): Promise<void>
    getSession(tokenHash: string): Promise<SessionRecord | null>
    deleteSession(tokenHash: string): Promise<void>

    // Adds one to a counter and returns its new value. expiresAt is only
    // housekeeping, when it may be deleted (SQLite's purgeExpired does that
    // some time after): a count isn't reset then, so a rate limit puts its time
    // window in the key.
    increment(key: string, expiresAt: Date): Promise<number>
}
