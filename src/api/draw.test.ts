import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import type {Pairing, RuleName} from '../shared/api.ts'
import {draw, repair, type DrawInput, type Random} from './draw.ts'

// A seeded generator (mulberry32), so a failure here can be replayed.
function seeded(seed: number): Random {
    let state = seed >>> 0
    return n => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
    }
}

const names = (n: number) => Array.from({length: n}, (_, i) => `p${i}`)

const input = (participantIds: string[], rules: Partial<DrawInput> = {}): DrawInput => ({
    participantIds, giftsEach: 1, exclusions: [], noSwaps: false, singleLoop: false, previous: [], ...rules,
})

// Pairings from giver → receiver pairs: pairs(['a', 'b'], ['b', 'a'])
function pairs(...edges: [string, string][]): Pairing[] {
    const byGiver = new Map<string, string[]>()
    for (const [g, r] of edges) byGiver.set(g, [...(byGiver.get(g) ?? []), r])
    return [...byGiver].map(([giverId, receiverIds]) => ({giverId, receiverIds}))
}

const edgesOf = (pairings: Pairing[]): [string, string][] =>
    pairings.flatMap(({giverId, receiverIds}) => receiverIds.map((r): [string, string] => [giverId, r]))

// Checks a draw against the rules, independently of draw.ts's own checks.
function breaks(pairings: Pairing[], rules: DrawInput): string | null {
    const ids = rules.participantIds
    const k = rules.giftsEach
    const edges = edgesOf(pairings)
    const has = (g: string, r: string) => edges.some(([x, y]) => x === g && y === r)
    if (pairings.length !== ids.length || new Set(pairings.map(p => p.giverId)).size !== ids.length) return 'not everyone gives'
    for (const {giverId, receiverIds} of pairings) {
        if (receiverIds.length !== k || new Set(receiverIds).size !== k) return `${giverId} doesn't buy for ${k} different people`
    }
    for (const id of ids) if (edges.filter(([, r]) => r === id).length !== k) return `${id} isn't bought for ${k} times`
    for (const [giverId, receiverId] of edges) {
        if (!ids.includes(giverId) || !ids.includes(receiverId)) return 'outsider'
        if (giverId === receiverId) return `${giverId} gets themselves`
        if (rules.exclusions.some(([a, b]) => (a === giverId && b === receiverId) || (b === giverId && a === receiverId))) {
            return `${giverId} gets ${receiverId}, who they're excluded from`
        }
        if (rules.previous.some(previous => edgesOf(previous).some(([g, r]) => g === giverId && r === receiverId))) {
            return `${giverId} gets ${receiverId} again`
        }
        if (rules.noSwaps && has(receiverId, giverId)) return `${giverId} and ${receiverId} swap`
    }
    if (rules.singleLoop && !roundsAreLoops(pairings) && !(ids.length <= 6 && loops(ids, edges, k))) return 'not one loop each round'
    return null
}

// Is each round (each giver's first receiver, their second…) one loop of
// everyone? (How draw.ts gives them.)
function roundsAreLoops(pairings: Pairing[]): boolean {
    const n = pairings.length
    return pairings[0].receiverIds.every((_, j) => {
        const next = new Map(pairings.map(p => [p.giverId, p.receiverIds[j]]))
        let at = pairings[0].giverId
        for (let step = 1; step < n; step++) {
            at = next.get(at)!
            if (at === pairings[0].giverId) return false
        }
        return next.get(at) === pairings[0].giverId
    })
}

// Can these edges be split into k loops, each through everyone? (For a
// draw laid out some other way, as everyFit's are: by brute force.)
function loops(ids: string[], edges: [string, string][], k: number): boolean {
    if (k === 0) return edges.length === 0
    const [first, ...rest] = ids
    let found = false
    // Every loop from the first person, by brute force (a handful of people)
    function extend(path: string[], left: string[]) {
        if (found) return
        const at = path.at(-1)!
        const hasEdge = (g: string, r: string) => edges.some(([x, y]) => x === g && y === r)
        if (left.length === 0) {
            if (!hasEdge(at, first)) return
            const loop = path.map((g, i): [string, string] => [g, path[(i + 1) % path.length]])
            const remaining = edges.filter(([g, r]) => !loop.some(([x, y]) => x === g && y === r))
            if (loops(ids, remaining, k - 1)) found = true
            return
        }
        for (const next of left) if (hasEdge(at, next)) extend([...path, next], left.filter(id => id !== next))
    }
    extend([first], rest)
    return found
}

// Every draw that fits, by brute force: each giver choosing k of the others.
function everyFit(rules: DrawInput): Pairing[][] {
    const ids = rules.participantIds
    const k = rules.giftsEach
    const fits: Pairing[][] = []
    const subsets = (from: string[], size: number): string[][] => size === 0
        ? [[]]
        : from.flatMap((id, i) => subsets(from.slice(i + 1), size - 1).map(rest => [id, ...rest]))
    const chosen: string[][] = []
    const received = new Map<string, number>()
    function extend() {
        if (chosen.length === ids.length) {
            const pairings = ids.map((giverId, i) => ({giverId, receiverIds: chosen[i]}))
            if (breaks(pairings, rules) === null) fits.push(pairings)
            return
        }
        const giver = ids[chosen.length]
        for (const subset of subsets(ids.filter(id => id !== giver), k)) {
            if (subset.some(r => (received.get(r) ?? 0) >= k)) continue
            for (const r of subset) received.set(r, (received.get(r) ?? 0) + 1)
            chosen.push(subset)
            extend()
            chosen.pop()
            for (const r of subset) received.set(r, received.get(r)! - 1)
        }
    }
    extend()
    return fits
}

const key = (pairings: Pairing[]) => edgesOf(pairings).map(([g, r]) => `${g}>${r}`).sort().join(' ')

function randomInstance(random: Random, maxPeople: number, giftsEach = 1): DrawInput {
    const ids = names(1 + random(maxPeople))
    const exclusions: [string, string][] = []
    for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
            if (random(100) < 15) exclusions.push([ids[i], ids[j]])
        }
    }
    // Previous draws, some including people not in this one
    const previous: Pairing[][] = []
    for (let d = random(3); d > 0; d--) {
        const pool = [...ids, 'gone']
        const shuffledPool = [...pool].sort(() => random(2) - 0.5)
        previous.push(pairs(...pool.map((g, i): [string, string] => [g, shuffledPool[i]]).filter(([g, r]) => g !== r)))
    }
    return {participantIds: ids, giftsEach, exclusions, previous, noSwaps: random(2) === 0, singleLoop: random(3) === 0}
}

describe('draw', () => {
    it('needs at least two people', () => {
        assert.deepEqual(draw(input([])), {ok: false, reason: 'too-few'})
        assert.deepEqual(draw(input(['a'])), {ok: false, reason: 'too-few'})
    })

    it('pairs two people with each other', () => {
        const outcome = draw(input(['a', 'b']))
        assert.deepEqual(outcome, {ok: true, pairings: [{giverId: 'a', receiverIds: ['b']}, {giverId: 'b', receiverIds: ['a']}]})
    })

    it('gives everyone one person, and nobody themselves, at any size', () => {
        const random = seeded(1)
        for (let n = 2; n <= 50; n++) {
            for (let run = 0; run < 5; run++) {
                const rules = input(names(n))
                const outcome = draw(rules, {random})
                assert.ok(outcome.ok, `no draw for ${n}`)
                assert.equal(breaks(outcome.pairings, rules), null)
            }
        }
    })

    it('makes one loop of everyone, when asked, at any size', () => {
        const random = seeded(2)
        for (let n = 2; n <= 50; n++) {
            const rules = input(names(n), {singleLoop: true})
            const outcome = draw(rules, {random})
            assert.ok(outcome.ok)
            assert.equal(breaks(outcome.pairings, rules), null)
        }
    })

    // The main check: on hundreds of random groups and rules small enough to
    // brute-force, it finds a draw exactly when one exists, and every draw it
    // finds keeps every rule, both by shuffling and by searching.
    for (const [mode, attempts] of [['shuffling', undefined], ['searching', 0]] as const) {
        it(`finds a draw exactly when the rules allow one (${mode})`, () => {
            const random = seeded(attempts === 0 ? 4 : 3)
            for (let run = 0; run < 1500; run++) {
                const rules = randomInstance(random, 7)
                const possible = everyFit(rules).length > 0
                const outcome = draw(rules, {random, attempts})
                const label = JSON.stringify(rules)
                if (rules.participantIds.length < 2) {
                    assert.deepEqual(outcome, {ok: false, reason: 'too-few'}, label)
                } else if (possible) {
                    assert.ok(outcome.ok, `missed a draw for ${label}`)
                    assert.equal(breaks(outcome.pairings, rules), null, label)
                } else {
                    assert.equal(outcome.ok, false, label)
                    assert.equal(!outcome.ok && outcome.reason, 'impossible', label)
                }
            }
        })
    }

    it('copes with tight rules in a big group', () => {
        // Fifty people in couples, avoiding a previous draw, no swaps, one loop
        const ids = names(50)
        const exclusions: [string, string][] = []
        for (let i = 0; i < 50; i += 2) exclusions.push([ids[i], ids[i + 1]])
        const previous = [ids.map((giverId, i) => ({giverId, receiverIds: [ids[(i + 2) % 50]]}))]
        const rules = input(ids, {exclusions, previous, noSwaps: true, singleLoop: true})
        for (const attempts of [undefined, 0]) {
            const outcome = draw(rules, {random: seeded(5), attempts})
            assert.ok(outcome.ok)
            assert.equal(breaks(outcome.pairings, rules), null)
        }
    })

    // Every draw that fits should be as likely as any other: the nine ways
    // four people can be paired off, and the six loops of four, each come up
    // about equally often (chi-squared, well inside p = 0.001).
    for (const [label, rules, expected] of [
        ['pairing off', input(names(4)), 9],
        ['loops', input(names(4), {singleLoop: true}), 6],
        ['with rules', input(names(5), {exclusions: [['p0', 'p1']], noSwaps: true}), 0],
    ] as const) {
        it(`picks every fitting draw equally often (${label})`, () => {
            const fits = everyFit(rules)
            if (expected) assert.equal(fits.length, expected)
            const counts = new Map(fits.map(f => [key(f), 0]))
            const random = seeded(6)
            const runs = fits.length * 2000
            for (let run = 0; run < runs; run++) {
                const outcome = draw(rules, {random})
                assert.ok(outcome.ok)
                const k = key(outcome.pairings)
                assert.ok(counts.has(k), `drew something that doesn't fit: ${k}`)
                counts.set(k, counts.get(k)! + 1)
            }
            const chiSquared = [...counts.values()].reduce((sum, count) => sum + (count - 2000) ** 2 / 2000, 0)
            // (five standard deviations above its mean: about p = 0.001 for
            // this many degrees of freedom)
            const freedom = counts.size - 1
            assert.ok(chiSquared < freedom + 5 * Math.sqrt(2 * freedom), `chi-squared ${chiSquared.toFixed(1)} over ${counts.size} draws`)
        })
    }

    describe('when no draw fits, names the rules in the way', () => {
        it('exclusions', () => {
            // b and c both have to buy for a
            const outcome = draw(input(['a', 'b', 'c'], {exclusions: [['b', 'c']]}))
            assert.deepEqual(outcome, {ok: false, reason: 'impossible', blockers: ['exclusions'], fewerGifts: null})
        })

        it('no swaps', () => {
            const outcome = draw(input(['a', 'b'], {noSwaps: true}))
            assert.deepEqual(outcome, {ok: false, reason: 'impossible', blockers: ['noSwaps'], fewerGifts: null})
        })

        it('repeats', () => {
            // Three people can only make the two loops, and both have been done
            const outcome = draw(input(['a', 'b', 'c'], {previous: [
                [{giverId: 'a', receiverIds: ['b']}, {giverId: 'b', receiverIds: ['c']}, {giverId: 'c', receiverIds: ['a']}],
                [{giverId: 'a', receiverIds: ['c']}, {giverId: 'c', receiverIds: ['b']}, {giverId: 'b', receiverIds: ['a']}],
            ]}))
            assert.deepEqual(outcome, {ok: false, reason: 'impossible', blockers: ['avoidRecentDraws'], fewerGifts: null})
        })

        it('one loop', () => {
            // Two couples who may only swap within the other couple: a⇄c and b⇄d
            const ab = [{giverId: 'a', receiverIds: ['d']}, {giverId: 'b', receiverIds: ['c']}, {giverId: 'c', receiverIds: ['b']}, {giverId: 'd', receiverIds: ['a']}]
            const outcome = draw(input(['a', 'b', 'c', 'd'], {
                exclusions: [['a', 'b'], ['c', 'd']],
                previous: [ab],
                singleLoop: true,
            }))
            // (without the exclusions a → b → d → c → a would do)
            assert.deepEqual(outcome, {ok: false, reason: 'impossible', blockers: ['exclusions', 'avoidRecentDraws', 'singleLoop'], fewerGifts: null})
        })

        it('none on its own', () => {
            // The exclusion alone rules it out, and so do the repeats alone
            const outcome = draw(input(['a', 'b', 'c'], {
                exclusions: [['b', 'c']],
                previous: [
                    [{giverId: 'a', receiverIds: ['b']}, {giverId: 'b', receiverIds: ['c']}, {giverId: 'c', receiverIds: ['a']}],
                    [{giverId: 'a', receiverIds: ['c']}, {giverId: 'c', receiverIds: ['b']}, {giverId: 'b', receiverIds: ['a']}],
                ],
            }))
            assert.deepEqual(outcome, {ok: false, reason: 'impossible', blockers: [], fewerGifts: null})
        })

        it('ignoring rules about people not in this draw', () => {
            const outcome = draw(input(['a', 'b'], {exclusions: [['a', 'z']], noSwaps: true}))
            assert.deepEqual(outcome, {ok: false, reason: 'impossible', blockers: ['noSwaps'], fewerGifts: null})
        })
    })

    describe('with more than one each', () => {
        it('needs more people than each buys for', () => {
            assert.deepEqual(draw(input(['a', 'b'], {giftsEach: 2})), {ok: false, reason: 'too-few'})
            const outcome = draw(input(['a', 'b', 'c'], {giftsEach: 2}))
            assert.ok(outcome.ok)
            // (everyone buys for both the others)
            assert.deepEqual(outcome.pairings.map(p => p.receiverIds.toSorted()), [['b', 'c'], ['a', 'c'], ['a', 'b']])
        })

        it('gives everyone that many different people, at any size', () => {
            const random = seeded(7)
            for (const giftsEach of [2, 3]) {
                for (let n = giftsEach + 1; n <= 50; n += 3) {
                    for (const rules of [{}, {singleLoop: true}, {noSwaps: true}]) {
                        const drawInput = input(names(n), {giftsEach, ...rules})
                        const outcome = draw(drawInput, {random})
                        // (without swaps, each pair can only go one way;
                        // and everyone buying for everyone else can't be
                        // laid out as loops for four or six people)
                        if (('noSwaps' in rules && n < 2 * giftsEach + 1) || ('singleLoop' in rules && n === giftsEach + 1 && (n === 4 || n === 6))) {
                            assert.equal(outcome.ok, false)
                            continue
                        }
                        assert.ok(outcome.ok, `no draw of ${giftsEach} each for ${n} with ${JSON.stringify(rules)}`)
                        assert.equal(breaks(outcome.pairings, drawInput), null)
                    }
                }
            }
        })

        // As above: against every draw there could be, for groups small
        // enough to list them all.
        for (const [mode, attempts] of [['shuffling', undefined], ['searching', 0]] as const) {
            it(`finds a draw exactly when the rules allow one (${mode})`, () => {
                const random = seeded(attempts === 0 ? 9 : 8)
                for (let run = 0; run < 400; run++) {
                    const giftsEach = 2 + random(2)
                    const rules = {...randomInstance(random, 3), giftsEach}
                    rules.participantIds = names(giftsEach + 1 + random(5 - giftsEach))
                    const possible = everyFit(rules).length > 0
                    const outcome = draw(rules, {random, attempts})
                    const label = JSON.stringify(rules)
                    if (possible) {
                        assert.ok(outcome.ok, `missed a draw for ${label}`)
                        assert.equal(breaks(outcome.pairings, rules), null, label)
                    } else {
                        assert.equal(outcome.ok, false, label)
                        assert.equal(!outcome.ok && outcome.reason, 'impossible', label)
                    }
                }
            })
        }

        it('comes up with every draw that fits', () => {
            // Four people buying for two each: each leaves out one of the
            // other three, nobody left out twice, so nine ways
            const rules = input(names(4), {giftsEach: 2})
            const fits = everyFit(rules)
            assert.equal(fits.length, 9)
            const seen = new Set<string>()
            const random = seeded(10)
            for (let run = 0; run < 1000; run++) {
                const outcome = draw(rules, {random})
                assert.ok(outcome.ok)
                seen.add(key(outcome.pairings))
            }
            assert.deepEqual([...seen].sort(), fits.map(key).sort())
        })

        it('copes with tight rules in a big group', () => {
            // Fifty people in couples, three each, avoiding a previous draw,
            // no swaps, a loop each round
            const ids = names(50)
            const exclusions: [string, string][] = []
            for (let i = 0; i < 50; i += 2) exclusions.push([ids[i], ids[i + 1]])
            const previous = [ids.map((giverId, i) => ({giverId, receiverIds: [ids[(i + 2) % 50], ids[(i + 3) % 50]]}))]
            const rules = input(ids, {giftsEach: 3, exclusions, previous, noSwaps: true, singleLoop: true})
            for (const attempts of [undefined, 0]) {
                const outcome = draw(rules, {random: seeded(11), attempts})
                assert.ok(outcome.ok)
                assert.equal(breaks(outcome.pairings, rules), null)
            }
        })

        it('says how many each could buy for, when fewer would work', () => {
            // Five people without swaps: two each fills every pair one way
            // round, so three can't
            assert.deepEqual(draw(input(names(5), {giftsEach: 3, noSwaps: true})),
                {ok: false, reason: 'impossible', blockers: ['noSwaps'], fewerGifts: 2})
            // Two couples buying for two each have to buy for the other
            // couple, both ways round
            assert.deepEqual(draw(input(['a', 'b', 'c', 'd'], {giftsEach: 2, exclusions: [['a', 'b'], ['c', 'd']], noSwaps: true})),
                {ok: false, reason: 'impossible', blockers: ['noSwaps'], fewerGifts: 1})
            // …and when fewer wouldn't help, says nothing of it
            assert.deepEqual(draw(input(['a', 'b', 'c'], {giftsEach: 2, exclusions: [['a', 'b']]})),
                {ok: false, reason: 'impossible', blockers: ['exclusions'], fewerGifts: null})
        })
    })

    it('lets two couples draw one loop between them', () => {
        const rules = input(['a', 'b', 'c', 'd'], {exclusions: [['a', 'b'], ['c', 'd']], noSwaps: true, singleLoop: true})
        const outcome = draw(rules)
        assert.ok(outcome.ok)
        assert.equal(breaks(outcome.pairings, rules), null)
    })
})

// The rules, some dropped
function relaxed(rules: DrawInput, dropped: RuleName[]): DrawInput {
    return {
        ...rules,
        exclusions: dropped.includes('exclusions') ? [] : rules.exclusions,
        previous: dropped.includes('avoidRecentDraws') ? [] : rules.previous,
        noSwaps: rules.noSwaps && !dropped.includes('noSwaps'),
        singleLoop: rules.singleLoop && !dropped.includes('singleLoop'),
    }
}

const allRules: RuleName[] = ['exclusions', 'avoidRecentDraws', 'noSwaps', 'singleLoop']
const weight: Record<RuleName, number> = {exclusions: 8, avoidRecentDraws: 4, noSwaps: 2, singleLoop: 1}
// Every set of rules to drop, least to lose first
const dropOrder = Array.from({length: 16}, (_, mask) => allRules.filter((_, i) => mask & (1 << i)))
    .toSorted((a, b) => a.reduce((sum, r) => sum + weight[r], 0) - b.reduce((sum, r) => sum + weight[r], 0))

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id))

describe('repair', () => {
    const loopOf = (ids: string[]) => ids.map((giverId, i) => ({giverId, receiverIds: [ids[(i + 1) % ids.length]]}))

    it('needs at least two people left, and more than each buys for', () => {
        const current = loopOf(['a', 'b', 'c'])
        assert.deepEqual(repair({...input(['a']), current, opened: []}), {ok: false, reason: 'too-few'})
        assert.deepEqual(repair({...input(['a', 'b'], {giftsEach: 2}), current, opened: []}), {ok: false, reason: 'too-few'})
    })

    it('changes only whoever was buying for them, when everyone else has opened theirs', () => {
        // p0 → p1 → p2 → p3 → p4 → p0, and p2 leaves: p1 has to have p3
        const ids = names(5)
        const outcome = repair({...input(ids.filter(id => id !== 'p2')), current: loopOf(ids), opened: ids})
        assert.deepEqual(outcome, {ok: true, unkept: [], changed: ['p1'], pairings: [
            {giverId: 'p0', receiverIds: ['p1']},
            {giverId: 'p1', receiverIds: ['p3']},
            {giverId: 'p3', receiverIds: ['p4']},
            {giverId: 'p4', receiverIds: ['p0']},
        ]})
    })

    it("draws again those who haven't opened theirs, and says nothing of them", () => {
        const ids = names(6)
        const random = seeded(12)
        for (let run = 0; run < 50; run++) {
            const outcome = repair({...input(ids.slice(1)), current: loopOf(ids), opened: ['p2', 'p3']}, {random})
            assert.ok(outcome.ok)
            assert.deepEqual(outcome.changed, [])
            assert.equal(breaks(outcome.pairings, input(ids.slice(1))), null)
            assert.deepEqual(outcome.pairings.filter(p => ['p2', 'p3'].includes(p.giverId)), [
                {giverId: 'p2', receiverIds: ['p3']},
                {giverId: 'p3', receiverIds: ['p4']},
            ])
        }
    })

    it("drops a rule, and says so, when there's no other way", () => {
        // p1 can only have p3, but they're a couple
        const ids = names(4)
        const rules = input(['p0', 'p1', 'p3'], {exclusions: [['p1', 'p3']], noSwaps: true})
        const outcome = repair({...rules, current: loopOf(ids), opened: ids})
        assert.ok(outcome.ok)
        assert.deepEqual(outcome.unkept, ['exclusions'])
        assert.deepEqual(outcome.pairings.find(p => p.giverId === 'p1'), {giverId: 'p1', receiverIds: ['p3']})
    })

    it("lets go of someone who's opened theirs only when it has to", () => {
        // p0 and p1 have each other, p2 and p3 each other, and p1 leaves:
        // p0 can't be left with only themselves, so p2 or p3 has to change
        const current = [
            {giverId: 'p0', receiverIds: ['p1']},
            {giverId: 'p1', receiverIds: ['p0']},
            {giverId: 'p2', receiverIds: ['p3']},
            {giverId: 'p3', receiverIds: ['p2']},
        ]
        const rules = input(['p0', 'p2', 'p3'])
        const random = seeded(13)
        const seen = new Set<string>()
        for (let run = 0; run < 40; run++) {
            const outcome = repair({...rules, current, opened: ['p0', 'p1', 'p2', 'p3']}, {random})
            assert.ok(outcome.ok)
            assert.equal(breaks(outcome.pairings, rules), null)
            assert.equal(outcome.changed.length, 2)
            assert.ok(outcome.changed.includes('p0'))
            seen.add(outcome.changed.join())
        }
        // (either of them, at random)
        assert.equal(seen.size, 2)
    })

    // On hundreds of random groups small enough to brute-force: everyone
    // who's opened theirs, and wasn't buying for whoever's leaving, is kept
    // whenever they can be; and then the rules dropped are the least it
    // could drop, and the rest are kept.
    for (const [mode, attempts] of [['shuffling', undefined], ['searching', 0]] as const) {
        it(`keeps who it can, and the most it can of the rules (${mode})`, () => {
            const random = seeded(attempts === 0 ? 15 : 14)
            let tried = 0
            let dropped = 0
            for (let run = 0; run < 1500; run++) {
                const rules = randomInstance(random, 7)
                const original = draw(rules, {random})
                if (!original.ok || rules.participantIds.length < 3) continue
                const ids = rules.participantIds
                const leaving = ids[random(ids.length)]
                const staying = ids.filter(id => id !== leaving)
                const opened = staying.filter(() => random(3) > 0)
                const before = new Map(original.pairings.map(p => [p.giverId, p.receiverIds]))
                const keep = opened.filter(id => !before.get(id)!.includes(leaving))
                const keeps = (pairings: Pairing[]) => keep.every(id => sameSet(pairings.find(p => p.giverId === id)!.receiverIds, before.get(id)!))
                const after = {...rules, participantIds: staying}
                const label = JSON.stringify({rules, original, leaving, opened})

                const outcome = repair({...after, current: original.pairings, opened}, {random, attempts})
                assert.ok(outcome.ok, label)
                tried++
                assert.equal(breaks(outcome.pairings, relaxed(after, allRules)), null, label)
                for (const id of opened) {
                    assert.equal(outcome.changed.includes(id), !sameSet(outcome.pairings.find(p => p.giverId === id)!.receiverIds, before.get(id)!), label)
                }
                const best = dropOrder.find(set => everyFit(relaxed(after, set)).some(keeps))
                if (best === undefined) {
                    // (nothing keeps them all, so someone else changes)
                    assert.ok(outcome.changed.some(id => keep.includes(id)), label)
                    continue
                }
                assert.ok(keeps(outcome.pairings), `didn't keep who it could: ${label}`)
                assert.deepEqual(outcome.unkept.toSorted(), best.toSorted(), label)
                assert.equal(breaks(outcome.pairings, relaxed(after, outcome.unkept)), null, label)
                if (best.length) dropped++
            }
            // (enough of each to mean something)
            assert.ok(tried > 500 && dropped > 20, `${tried} tried, ${dropped} dropping rules`)
        })
    }

    it('with more than one each, keeps the others whoever was buying for them had', () => {
        const random = seeded(16)
        for (let run = 0; run < 300; run++) {
            const giftsEach = 2 + random(2)
            const ids = names(giftsEach + 2 + random(4))
            const rules = input(ids, {giftsEach, noSwaps: random(2) === 0 && ids.length > 2 * giftsEach})
            const original = draw(rules, {random})
            assert.ok(original.ok)
            const leaving = ids[random(ids.length)]
            const staying = ids.filter(id => id !== leaving)
            const opened = staying.filter(() => random(2) > 0)
            const after = {...rules, participantIds: staying}
            const outcome = repair({...after, current: original.pairings, opened}, {random})
            const label = JSON.stringify({original, leaving, opened})
            assert.ok(outcome.ok, label)
            assert.equal(breaks(outcome.pairings, relaxed(after, outcome.unkept)), null, label)
            for (const id of opened) {
                const had: string[] = original.pairings.find(p => p.giverId === id)!.receiverIds
                const has: string[] = outcome.pairings.find(p => p.giverId === id)!.receiverIds
                assert.equal(outcome.changed.includes(id), !sameSet(has, had), label)
            }
        }
    })

    it('with more than one each, changes only those who were buying for them, when everyone else has opened theirs', () => {
        // Two rounds, p0 → p1 → … → p5 → p0 and p0 → p2 → p4 → p1 → p5 →
        // p3 → p0, and p3 leaves. p2 (who had p3 first) can't just have p4
        // instead (they have them second already), nor p5 (who had p3
        // second) p0, so they're drawn again, and nobody else who's opened
        // theirs
        const ids = names(6)
        const second = ['p0', 'p2', 'p4', 'p1', 'p5', 'p3']
        const current = ids.map((giverId, i) => ({giverId, receiverIds: [ids[(i + 1) % 6], second[(second.indexOf(giverId) + 1) % 6]]}))
        const after = input(ids.filter(id => id !== 'p3'), {giftsEach: 2})
        const random = seeded(19)
        for (let run = 0; run < 30; run++) {
            const outcome = repair({...after, current, opened: ids}, {random})
            assert.ok(outcome.ok)
            assert.equal(breaks(outcome.pairings, after), null)
            assert.deepEqual(outcome.changed.toSorted(), ['p2', 'p5'])
        }
    })

    it('picks every way of finishing it equally often', () => {
        // p0 → p1 → p2 → p3 → p4 → p5 → p0, p5 leaves, p1 has opened theirs:
        // p1 keeps p2, and the rest are any way that fits
        const ids = names(6)
        const after = input(ids.slice(0, 5))
        const keeps = (pairings: Pairing[]) => sameSet(pairings.find(p => p.giverId === 'p1')!.receiverIds, ['p2'])
        const fits = everyFit(after).filter(keeps)
        const counts = new Map(fits.map(f => [key(f), 0]))
        const random = seeded(17)
        const runs = fits.length * 2000
        for (let run = 0; run < runs; run++) {
            const outcome = repair({...after, current: loopOf(ids), opened: ['p1']}, {random})
            assert.ok(outcome.ok)
            const k = key(outcome.pairings)
            assert.ok(counts.has(k), `drew something that doesn't fit: ${k}`)
            counts.set(k, counts.get(k)! + 1)
        }
        const chiSquared = [...counts.values()].reduce((sum, count) => sum + (count - 2000) ** 2 / 2000, 0)
        const freedom = counts.size - 1
        assert.ok(chiSquared < freedom + 5 * Math.sqrt(2 * freedom), `chi-squared ${chiSquared.toFixed(1)} over ${counts.size} draws`)
    })

    it('copes with a big group', () => {
        // Fifty people in couples, three each, no swaps, a loop each round;
        // one leaves, and half have opened theirs
        const ids = names(50)
        const exclusions: [string, string][] = []
        for (let i = 0; i < 50; i += 2) exclusions.push([ids[i], ids[i + 1]])
        const rules = input(ids, {giftsEach: 3, exclusions, noSwaps: true, singleLoop: true})
        const random = seeded(18)
        const original = draw(rules, {random})
        assert.ok(original.ok)
        const after = {...rules, participantIds: ids.slice(1)}
        const outcome = repair({...after, current: original.pairings, opened: ids.filter((_, i) => i % 2 === 0)}, {random})
        assert.ok(outcome.ok)
        assert.deepEqual(outcome.unkept, [])
        assert.equal(breaks(outcome.pairings, after), null)
    })
})
