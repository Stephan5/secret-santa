import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {before, describe, it} from 'node:test'
import {defaultRules} from '../../shared/api.ts'
import {groupsFromScan, type AttributeValue} from './dynamo-export.ts'
import {MemoryStore} from './memory.ts'
import {SqliteStore} from './sqlite.ts'
import {ConflictError, type GroupAggregate, type GroupRecord, type PersonRecord, type Store} from './store.ts'

// The same tests for both stores, so the in-memory one the API's tests and
// local development use behaves as SQLite, the real one, does.

const group = (id = randomUUID()): GroupRecord => ({
    id,
    name: 'Blakeslee Christmas',
    adminPasswordHash: 'hash',
    organiserId: null,
    rules: defaultRules,
    createdAt: '2026-11-01T00:00:00.000Z',
    failedLogins: 0,
    lockedUntil: null,
})

const person = (id: string, name = id): PersonRecord => ({id, name, active: true, createdAt: '2026-11-01T00:00:00.000Z'})

const pending = (id: string, participantIds: string[]) => ({
    id,
    name: '2026',
    status: 'pending' as const,
    participantIds,
    giftsEach: 1,
    resultsVisibleFrom: null,
    createdAt: '2026-11-02T00:00:00.000Z',
    drawnAt: null,
    budget: null,
    giftDay: null,
    message: null,
})

const loop = [
    {giverId: 'a', receiverIds: ['b']},
    {giverId: 'b', receiverIds: ['c']},
    {giverId: 'c', receiverIds: ['a']},
]
const otherLoop = [
    {giverId: 'a', receiverIds: ['c']},
    {giverId: 'c', receiverIds: ['b']},
    {giverId: 'b', receiverIds: ['a']},
]

function contract(label: string, makeStore: () => Store) {
    describe(label, () => {
        let store: Store
        before(() => {
            store = makeStore()
        })

        // A group of three with a 2026 draw, drawn as a → b → c → a.
        async function drawnGroup() {
            const g = group()
            await store.createGroup(g, [person('a'), person('b'), person('c')])
            await store.createDraw(g.id, pending('d1', ['a', 'b', 'c']))
            await store.saveDraw(g.id, 'd1', 'pending', '2026-11-03T00:00:00.000Z', loop)
            return g.id
        }

        it('keeps a group and its people', async () => {
            const g = group()
            await store.createGroup(g, [person('a', 'Mum'), person('b', 'Dad')])
            const loaded = await store.getGroup(g.id)
            assert.deepEqual(loaded, {group: g, people: [person('a', 'Mum'), person('b', 'Dad')], draws: [], pairings: []})
        })

        it("doesn't know groups it hasn't got", async () => {
            assert.equal(await store.getGroup(randomUUID()), null)
        })

        it("won't create a group twice", async () => {
            const g = group()
            await store.createGroup(g, [])
            await assert.rejects(store.createGroup(g, []), ConflictError)
        })

        it('updates a group, setting and clearing fields', async () => {
            const g = group()
            await store.createGroup(g, [])
            const rules = {...defaultRules, exclusions: [['a', 'b']] as [string, string][], noSwaps: true}
            await store.updateGroup(g.id, {name: 'Renamed', organiserId: 'a', rules, failedLogins: 3, lockedUntil: '2026-11-05T00:00:00.000Z'})
            assert.deepEqual((await store.getGroup(g.id))?.group,
                {...g, name: 'Renamed', organiserId: 'a', rules, failedLogins: 3, lockedUntil: '2026-11-05T00:00:00.000Z'})
            await store.updateGroup(g.id, {failedLogins: 0, lockedUntil: null})
            assert.deepEqual((await store.getGroup(g.id))?.group, {...g, name: 'Renamed', organiserId: 'a', rules})
        })

        it('leaves fields an update leaves out, or gives as undefined', async () => {
            const g = group()
            await store.createGroup(g, [person('a', 'Mum')])
            await store.updateGroup(g.id, {name: undefined, rules: undefined, failedLogins: 2})
            await store.updatePerson(g.id, 'a', {name: undefined, active: false})
            const loaded = (await store.getGroup(g.id))!
            assert.deepEqual(loaded.group, {...g, failedLogins: 2})
            assert.deepEqual(loaded.people, [{...person('a', 'Mum'), active: false}])
        })

        it('adds and updates people', async () => {
            const g = group()
            await store.createGroup(g, [])
            await store.addPerson(g.id, person('a', 'Mum'))
            await assert.rejects(store.addPerson(g.id, person('a', 'Mum')), ConflictError)
            await store.updatePerson(g.id, 'a', {name: 'Mother', active: false})
            assert.deepEqual((await store.getGroup(g.id))?.people, [{...person('a', 'Mother'), active: false}])
            await assert.rejects(store.updatePerson(g.id, 'nobody', {name: 'X'}), ConflictError)
        })

        it('updates a draw only while it has the status expected', async () => {
            const g = group()
            await store.createGroup(g, [])
            await store.createDraw(g.id, pending('d1', ['a', 'b']))
            await assert.rejects(store.createDraw(g.id, pending('d1', ['a', 'b'])), ConflictError)
            await store.updateDraw(g.id, 'd1', 'pending', {name: '2027', participantIds: ['a', 'b', 'c'], resultsVisibleFrom: '2026-12-25T00:00:00.000Z'})
            await assert.rejects(store.updateDraw(g.id, 'd1', 'drawn', {name: 'nope'}), ConflictError)
            await assert.rejects(store.updateDraw(g.id, 'nope', 'pending', {name: 'nope'}), ConflictError)
            const [draw] = (await store.getGroup(g.id))!.draws
            assert.deepEqual(draw, {...pending('d1', ['a', 'b', 'c']), name: '2027', resultsVisibleFrom: '2026-12-25T00:00:00.000Z'})
            await store.updateDraw(g.id, 'd1', 'pending', {resultsVisibleFrom: null})
            assert.equal((await store.getGroup(g.id))!.draws[0].resultsVisibleFrom, null)
        })

        it("keeps a draw's details, and clears them", async () => {
            const g = group()
            await store.createGroup(g, [])
            const details = {budget: {amount: 25, currency: 'GBP' as const}, giftDay: '2026-12-24', message: "At Gran's.\nBring mince pies."}
            await store.createDraw(g.id, {...pending('d1', ['a', 'b']), ...details})
            assert.deepEqual((await store.getGroup(g.id))!.draws[0], {...pending('d1', ['a', 'b']), ...details})
            await store.updateDraw(g.id, 'd1', 'pending', {budget: {amount: 30, currency: 'EUR'}, giftDay: null})
            assert.deepEqual((await store.getGroup(g.id))!.draws[0],
                {...pending('d1', ['a', 'b']), ...details, budget: {amount: 30, currency: 'EUR'}, giftDay: null})
            await store.updateDraw(g.id, 'd1', 'pending', {budget: null, message: null})
            assert.deepEqual((await store.getGroup(g.id))!.draws[0], pending('d1', ['a', 'b']))
        })

        it('saves a draw and its pairings together', async () => {
            const groupId = await drawnGroup()
            const loaded = (await store.getGroup(groupId))!
            assert.equal(loaded.draws[0].status, 'drawn')
            assert.equal(loaded.draws[0].drawnAt, '2026-11-03T00:00:00.000Z')
            assert.deepEqual(
                loaded.pairings.toSorted((x, y) => x.giverId.localeCompare(y.giverId)),
                loop.map(p => ({drawId: 'd1', ...p, revealedAt: null, deviceHash: null, changedAt: null})))
            // (not twice from pending)
            await assert.rejects(store.saveDraw(groupId, 'd1', 'pending', '2026-11-04T00:00:00.000Z', otherLoop), ConflictError)
        })

        it('keeps more than one receiver for each giver', async () => {
            const g = group()
            await store.createGroup(g, [person('a'), person('b'), person('c')])
            await store.createDraw(g.id, {...pending('d1', ['a', 'b', 'c']), giftsEach: 2})
            const both = [
                {giverId: 'a', receiverIds: ['b', 'c']},
                {giverId: 'b', receiverIds: ['c', 'a']},
                {giverId: 'c', receiverIds: ['a', 'b']},
            ]
            await store.saveDraw(g.id, 'd1', 'pending', '2026-11-03T00:00:00.000Z', both)
            const loaded = (await store.getGroup(g.id))!
            assert.equal(loaded.draws[0].giftsEach, 2)
            assert.deepEqual(
                loaded.pairings.toSorted((x, y) => x.giverId.localeCompare(y.giverId)),
                both.toSorted((x, y) => x.giverId.localeCompare(y.giverId)).map(p => ({drawId: 'd1', ...p, revealedAt: null, deviceHash: null, changedAt: null})))
            const revealed = await store.reveal(g.id, 'd1', 'b', 'device-1', '2026-11-05T00:00:00.000Z')
            assert.deepEqual(revealed.outcome === 'revealed' && revealed.pairing.receiverIds, ['c', 'a'])
        })

        it('redraws only while nobody has looked, all or nothing', async () => {
            const groupId = await drawnGroup()
            await store.saveDraw(groupId, 'd1', 'drawn', '2026-11-04T00:00:00.000Z', otherLoop)
            const receiverOf = async (giverId: string) =>
                (await store.getGroup(groupId))!.pairings.find(p => p.giverId === giverId)!.receiverIds[0]
            assert.equal(await receiverOf('a'), 'c')

            await store.reveal(groupId, 'd1', 'b', 'device-1', '2026-11-05T00:00:00.000Z')
            await assert.rejects(store.saveDraw(groupId, 'd1', 'drawn', '2026-11-06T00:00:00.000Z', loop), ConflictError)
            // (a's pairing, which nobody had looked at, is untouched too)
            assert.equal(await receiverOf('a'), 'c')
            assert.equal((await store.getGroup(groupId))!.draws[0].drawnAt, '2026-11-04T00:00:00.000Z')
        })

        it('reveals a pairing to the first browser that asks, and only to it', async () => {
            const groupId = await drawnGroup()
            const first = await store.reveal(groupId, 'd1', 'a', 'device-1', '2026-11-05T00:00:00.000Z')
            assert.deepEqual(first, {outcome: 'revealed', pairing: {
                drawId: 'd1', giverId: 'a', receiverIds: ['b'], revealedAt: '2026-11-05T00:00:00.000Z', deviceHash: 'device-1', changedAt: null,
            }})
            // Again in the same browser: the same, still revealed when it first was
            assert.deepEqual(await store.reveal(groupId, 'd1', 'a', 'device-1', '2026-11-06T00:00:00.000Z'), first)
            assert.deepEqual(await store.reveal(groupId, 'd1', 'a', 'device-2', '2026-11-06T00:00:00.000Z'), {outcome: 'elsewhere'})
            assert.deepEqual(await store.reveal(groupId, 'd1', 'nobody', 'device-1', '2026-11-06T00:00:00.000Z'), {outcome: 'missing'})
            assert.deepEqual(await store.reveal(groupId, 'd2', 'a', 'device-1', '2026-11-06T00:00:00.000Z'), {outcome: 'missing'})
        })

        it('reveals to only one of two browsers asking at once', async () => {
            const groupId = await drawnGroup()
            const results = await Promise.all(Array.from({length: 8}, (_, i) =>
                store.reveal(groupId, 'd1', 'a', `device-${i}`, '2026-11-05T00:00:00.000Z')))
            assert.equal(results.filter(r => r.outcome === 'revealed').length, 1)
            assert.equal(results.filter(r => r.outcome === 'elsewhere').length, 7)
        })

        it('resets a reveal, so another browser can have it', async () => {
            const groupId = await drawnGroup()
            await store.reveal(groupId, 'd1', 'a', 'device-1', '2026-11-05T00:00:00.000Z')
            await store.resetReveal(groupId, 'd1', 'a')
            const pairing = (await store.getGroup(groupId))!.pairings.find(p => p.giverId === 'a')
            assert.deepEqual(pairing, {drawId: 'd1', giverId: 'a', receiverIds: ['b'], revealedAt: null, deviceHash: null, changedAt: null})
            assert.equal((await store.reveal(groupId, 'd1', 'a', 'device-2', '2026-11-06T00:00:00.000Z')).outcome, 'revealed')
            await assert.rejects(store.resetReveal(groupId, 'd1', 'nobody'), ConflictError)
        })

        it('undoes a draw only while nobody has looked', async () => {
            const groupId = await drawnGroup()
            await store.undoDraw(groupId, 'd1', ['a', 'b', 'c'])
            let loaded = (await store.getGroup(groupId))!
            assert.deepEqual(loaded.draws[0], pending('d1', ['a', 'b', 'c']))
            assert.deepEqual(loaded.pairings, [])
            await assert.rejects(store.undoDraw(groupId, 'd1', []), ConflictError)

            await store.saveDraw(groupId, 'd1', 'pending', '2026-11-04T00:00:00.000Z', loop)
            await store.reveal(groupId, 'd1', 'c', 'device-1', '2026-11-05T00:00:00.000Z')
            await assert.rejects(store.undoDraw(groupId, 'd1', ['a', 'b', 'c']), ConflictError)
            loaded = (await store.getGroup(groupId))!
            assert.equal(loaded.draws[0].status, 'drawn')
            assert.equal(loaded.pairings.length, 3)
        })

        it('deletes a draw only while nobody has looked', async () => {
            const groupId = await drawnGroup()
            await store.reveal(groupId, 'd1', 'a', 'device-1', '2026-11-05T00:00:00.000Z')
            await assert.rejects(store.deleteDraw(groupId, 'd1', ['a', 'b', 'c']), ConflictError)
            assert.equal((await store.getGroup(groupId))!.pairings.length, 3)
            await store.resetReveal(groupId, 'd1', 'a')
            await store.deleteDraw(groupId, 'd1', ['a', 'b', 'c'])
            const loaded = (await store.getGroup(groupId))!
            assert.deepEqual([loaded.draws, loaded.pairings], [[], []])
            await assert.rejects(store.deleteDraw(groupId, 'd1', []), ConflictError)
        })

        describe('taking someone out of a drawn draw', () => {
            // a → b → c → d → a, and b leaves: a now has c. a and d have
            // opened theirs, c hasn't.
            async function fourDrawn() {
                const g = group()
                await store.createGroup(g, ['a', 'b', 'c', 'd'].map(id => person(id)))
                await store.createDraw(g.id, pending('d1', ['a', 'b', 'c', 'd']))
                await store.saveDraw(g.id, 'd1', 'pending', '2026-11-03T00:00:00.000Z', [
                    {giverId: 'a', receiverIds: ['b']},
                    {giverId: 'b', receiverIds: ['c']},
                    {giverId: 'c', receiverIds: ['d']},
                    {giverId: 'd', receiverIds: ['a']},
                ])
                await store.reveal(g.id, 'd1', 'a', 'device-a', '2026-11-04T00:00:00.000Z')
                await store.reveal(g.id, 'd1', 'd', 'device-d', '2026-11-04T00:00:00.000Z')
                return g.id
            }
            // (c had d, but d keeps a, so c has d: unchanged, but written,
            // as the API would)
            const change = {
                personId: 'b',
                expectedParticipantIds: ['a', 'b', 'c', 'd'],
                participantIds: ['a', 'c', 'd'],
                pairings: [
                    {giverId: 'a', receiverIds: ['c'], revealedAt: '2026-11-04T00:00:00.000Z', changed: true},
                    {giverId: 'c', receiverIds: ['d'], revealedAt: null, changed: false},
                ],
                now: '2026-11-10T00:00:00.000Z',
            }

            it('rewrites the pairings, marking those already opened changed', async () => {
                const groupId = await fourDrawn()
                await store.removeFromDraw(groupId, 'd1', change)
                const loaded = (await store.getGroup(groupId))!
                assert.deepEqual(loaded.draws[0].participantIds, ['a', 'c', 'd'])
                assert.deepEqual(loaded.pairings.toSorted((x, y) => x.giverId.localeCompare(y.giverId)), [
                    {drawId: 'd1', giverId: 'a', receiverIds: ['c'], revealedAt: '2026-11-04T00:00:00.000Z', deviceHash: 'device-a', changedAt: '2026-11-10T00:00:00.000Z'},
                    {drawId: 'd1', giverId: 'c', receiverIds: ['d'], revealedAt: null, deviceHash: null, changedAt: null},
                    {drawId: 'd1', giverId: 'd', receiverIds: ['a'], revealedAt: '2026-11-04T00:00:00.000Z', deviceHash: 'device-d', changedAt: null},
                ])
                const again = await store.reveal(groupId, 'd1', 'a', 'device-a', '2026-11-11T00:00:00.000Z')
                assert.deepEqual(again.outcome === 'revealed' && [again.pairing.receiverIds, again.pairing.changedAt], [['c'], '2026-11-10T00:00:00.000Z'])
                // (and forgets it changed once it's reset)
                await store.resetReveal(groupId, 'd1', 'a')
                assert.equal((await store.getGroup(groupId))!.pairings.find(p => p.giverId === 'a')!.changedAt, null)
                // (not twice)
                await assert.rejects(store.removeFromDraw(groupId, 'd1', change), ConflictError)
            })

            it("changes nothing if someone's opened theirs, or had it reset, since", async () => {
                for (const meanwhile of [
                    (groupId: string) => store.reveal(groupId, 'd1', 'c', 'device-c', '2026-11-09T00:00:00.000Z'),
                    (groupId: string) => store.resetReveal(groupId, 'd1', 'a'),
                ]) {
                    const groupId = await fourDrawn()
                    const before = await store.getGroup(groupId)
                    await meanwhile(groupId)
                    const between = await store.getGroup(groupId)
                    await assert.rejects(store.removeFromDraw(groupId, 'd1', change), ConflictError)
                    assert.deepEqual(await store.getGroup(groupId), between)
                    assert.notDeepEqual(between, before)
                }
            })

            it('only from a drawn draw, with the participants it was read with', async () => {
                const groupId = await fourDrawn()
                await assert.rejects(store.removeFromDraw(groupId, 'd1', {...change, pairings: [], expectedParticipantIds: ['a', 'b', 'c']}), ConflictError)
                const g = group()
                await store.createGroup(g, [person('a'), person('b'), person('c')])
                await store.createDraw(g.id, pending('d1', ['a', 'b', 'c']))
                await assert.rejects(store.removeFromDraw(g.id, 'd1', {...change, pairings: [], expectedParticipantIds: ['a', 'b', 'c']}), ConflictError)
            })
        })

        it('keeps sessions', async () => {
            const session = {tokenHash: randomUUID(), groupId: 'g', expiresAt: '2026-11-05T00:00:00.000Z'}
            await store.putSession(session)
            assert.deepEqual(await store.getSession(session.tokenHash), session)
            await store.deleteSession(session.tokenHash)
            assert.equal(await store.getSession(session.tokenHash), null)
        })

        it('counts', async () => {
            const key = randomUUID()
            const expiresAt = new Date(Date.now() + 60_000)
            assert.equal(await store.increment(key, expiresAt), 1)
            assert.equal(await store.increment(key, expiresAt), 2)
            assert.equal(await store.increment(randomUUID(), expiresAt), 1)
        })

        // (whatever the clock says: the API's clock isn't always the real one)
        it('keeps counting past a counter\'s expiry', async () => {
            const key = randomUUID()
            const expired = new Date(Date.now() - 60_000)
            assert.equal(await store.increment(key, expired), 1)
            assert.equal(await store.increment(key, expired), 2)
        })
    })
}

contract('MemoryStore', () => new MemoryStore())

contract('SqliteStore', () => new SqliteStore(':memory:'))

describe('SqliteStore, besides', () => {
    it('keeps everything in its file, across opening it again', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'secret-santa-'))
        try {
            const path = join(dir, 'test.db')
            const first = new SqliteStore(path)
            const g = group()
            await first.createGroup(g, [person('a'), person('b')])
            await first.createDraw(g.id, pending('d1', ['a', 'b']))
            await first.saveDraw(g.id, 'd1', 'pending', '2026-11-03T00:00:00.000Z', [
                {giverId: 'a', receiverIds: ['b']}, {giverId: 'b', receiverIds: ['a']},
            ])
            await first.reveal(g.id, 'd1', 'a', 'device-1', '2026-11-04T00:00:00.000Z')
            const before = await first.getGroup(g.id)
            first.close()

            const second = new SqliteStore(path)
            assert.deepEqual(await second.getGroup(g.id), before)
            second.close()
        } finally {
            rmSync(dir, {recursive: true, force: true})
        }
    })

    it('imports a whole group, revealed pairings and all, once', async () => {
        const store = new SqliteStore(':memory:')
        const g = group()
        const aggregate: GroupAggregate = {
            group: {...g, organiserId: 'a', failedLogins: 2, lockedUntil: '2026-11-05T00:00:00.000Z'},
            people: [person('a', 'Mum'), {...person('b', 'Dad'), active: false}],
            draws: [{...pending('d1', ['a', 'b']), status: 'drawn' as const, drawnAt: '2026-11-03T00:00:00.000Z',
                budget: {amount: 20, currency: 'GBP'}, giftDay: '2026-12-25', message: 'Hi'}],
            pairings: [
                {drawId: 'd1', giverId: 'a', receiverIds: ['b'], revealedAt: '2026-11-04T00:00:00.000Z', deviceHash: 'h', changedAt: null},
                {drawId: 'd1', giverId: 'b', receiverIds: ['a'], revealedAt: null, deviceHash: null, changedAt: null},
            ],
        }
        await store.importGroup(aggregate)
        assert.deepEqual(await store.getGroup(g.id), aggregate)
        await assert.rejects(store.importGroup(aggregate), ConflictError)
        assert.deepEqual(store.counts(), {groups: 1, people: 2, draws: 1, pairings: 2})
    })

    it('forgets expired sessions and counters', async () => {
        const store = new SqliteStore(':memory:')
        const now = new Date('2026-12-01T12:00:00.000Z')
        await store.putSession({tokenHash: 'old', groupId: 'g', expiresAt: '2026-12-01T11:00:00.000Z'})
        await store.putSession({tokenHash: 'new', groupId: 'g', expiresAt: '2026-12-01T13:00:00.000Z'})
        await store.increment('old', new Date('2026-12-01T11:00:00.000Z'))
        await store.increment('new', new Date('2026-12-01T13:00:00.000Z'))
        store.purgeExpired(now)
        assert.equal(await store.getSession('old'), null)
        assert.ok(await store.getSession('new'))
        assert.equal(await store.increment('old', new Date('2026-12-01T13:00:00.000Z')), 1)
        assert.equal(await store.increment('new', new Date('2026-12-01T13:00:00.000Z')), 2)
    })
})

describe("the old DynamoDB table's export", () => {
    const S = (value: string) => ({S: value})
    const scan: {Items: Record<string, AttributeValue>[]} = {Items: [
        {pk: S('G#g1'), sk: S('GROUP'), name: S('Blakeslees'), adminPasswordHash: S('hash'), createdAt: S('2025-11-01T00:00:00.000Z'),
            rules: {M: {exclusions: {L: [{L: [S('a'), S('b')]}]}, avoidRecentDraws: {N: '1'}, noSwaps: {BOOL: false}, singleLoop: {BOOL: true}}}},
        {pk: S('G#g1'), sk: S('PERSON#b'), id: S('b'), name: S('Dad'), active: {BOOL: false}, createdAt: S('2025-11-01T00:00:01.000Z')},
        {pk: S('G#g1'), sk: S('PERSON#a'), id: S('a'), name: S('Mum'), active: {BOOL: true}, createdAt: S('2025-11-01T00:00:00.000Z')},
        // From before each could buy for more than one, or had a budget
        {pk: S('G#g1'), sk: S('DRAW#d1'), id: S('d1'), name: S('2025'), status: S('drawn'), participantIds: {L: [S('a'), S('b')]},
            createdAt: S('2025-11-02T00:00:00.000Z'), drawnAt: S('2025-11-03T00:00:00.000Z')},
        {pk: S('G#g1'), sk: S('PAIR#d1#a'), drawId: S('d1'), giverId: S('a'), receiverId: S('b'),
            revealedAt: S('2025-11-04T00:00:00.000Z'), deviceHash: S('h')},
        {pk: S('G#g1'), sk: S('DRAW#d2'), id: S('d2'), name: S('2026'), status: S('pending'), participantIds: {L: [S('a'), S('b')]},
            giftsEach: {N: '2'}, createdAt: S('2026-11-02T00:00:00.000Z'), resultsVisibleFrom: S('2026-12-25T10:00:00.000Z'),
            budget: {M: {amount: {N: '20'}, currency: S('GBP')}}, giftDay: S('2026-12-25'), message: S('Hi')},
        {pk: S('S#tokenhash'), sk: S('SESSION'), groupId: S('g1'), expiresAt: S('2026-12-01T00:00:00.000Z'), ttl: {N: '1'}},
        {pk: S('C#groups:1.2.3.4'), sk: S('COUNTER'), count: {N: '3'}, ttl: {N: '1'}},
    ]}

    it('reads groups, filling in what older items left out, and leaves sessions and counters', () => {
        assert.deepEqual(groupsFromScan(scan), [{
            group: {id: 'g1', name: 'Blakeslees', adminPasswordHash: 'hash', organiserId: null, createdAt: '2025-11-01T00:00:00.000Z',
                rules: {exclusions: [['a', 'b']], avoidRecentDraws: 1, noSwaps: false, singleLoop: true}, failedLogins: 0, lockedUntil: null},
            people: [
                {id: 'a', name: 'Mum', active: true, createdAt: '2025-11-01T00:00:00.000Z'},
                {id: 'b', name: 'Dad', active: false, createdAt: '2025-11-01T00:00:01.000Z'},
            ],
            draws: [
                {id: 'd1', name: '2025', status: 'drawn', participantIds: ['a', 'b'], giftsEach: 1, resultsVisibleFrom: null,
                    createdAt: '2025-11-02T00:00:00.000Z', drawnAt: '2025-11-03T00:00:00.000Z', budget: null, giftDay: null, message: null},
                {id: 'd2', name: '2026', status: 'pending', participantIds: ['a', 'b'], giftsEach: 2, resultsVisibleFrom: '2026-12-25T10:00:00.000Z',
                    createdAt: '2026-11-02T00:00:00.000Z', drawnAt: null, budget: {amount: 20, currency: 'GBP'}, giftDay: '2026-12-25', message: 'Hi'},
            ],
            pairings: [
                {drawId: 'd1', giverId: 'a', receiverIds: ['b'], revealedAt: '2025-11-04T00:00:00.000Z', deviceHash: 'h', changedAt: null},
            ],
        }])
    })

    it('goes into SQLite as it came out', async () => {
        const store = new SqliteStore(':memory:')
        const [aggregate] = groupsFromScan(scan)
        await store.importGroup(aggregate)
        assert.deepEqual(await store.getGroup('g1'), aggregate)
    })
})
