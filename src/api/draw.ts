import {randomInt} from 'node:crypto'
import type {Pairing, RuleName} from '../shared/api.ts'

// Drawing names: who buys for whom, for everyone in a draw at once, so the
// last person can't be left with only their own name in the hat.
//
// Each person buys for giftsEach others (one, usually), and is bought for by
// as many. The draw is that many rounds, each a random permutation in which
// nobody gets themselves, and no round gives anyone someone they already
// have in another. Across them all, nobody gets someone they're excluded
// from or who they had in the previous draws to avoid, and, if asked, nobody
// gets the person who has them (no swaps), and each round forms one loop of
// everyone.
//
// With one each it is uniformly random over every permutation that fits, by
// rejection sampling: shuffle, and keep the first that fits. With more, each
// round is sampled that way in turn, given the rounds before it, starting
// again if one runs out of options: random, though not quite uniform over
// who-buys-for-whom. If the rules leave so few that a few thousand shuffles
// miss them all, a randomised search finds one instead (not quite uniform,
// but still random), or proves there's none, in which case the rules that
// stand in the way are named.
//
// Taking someone out of a draw that's been drawn (repair, below) keeps
// everyone who's opened theirs as they are, and draws the rest again: those
// who haven't looked, and whoever was buying for whoever's leaving. The
// rules are kept if they can be, but don't stop it: if they can't all be,
// it drops the least of them it can, and says which.

export type DrawInput = {
    participantIds: string[]
    // How many people each buys for
    giftsEach: number
    exclusions: [string, string][]
    noSwaps: boolean
    singleLoop: boolean
    // The pairings of the previous draws to avoid repeating, already cut
    // down to the last N.
    previous: Pairing[][]
}

export type DrawOutcome =
    | {ok: true, pairings: Pairing[]}
    // Fewer than two people, or not enough for each to buy for giftsEach
    | {ok: false, reason: 'too-few'}
    // blockers: the rules that, each dropped on its own, would make a draw
    // possible. Empty if dropping any one of them wouldn't be enough.
    // fewerGifts: with more than one each, the most each could buy for
    // with the rules as they are, if any.
    | {ok: false, reason: 'impossible', blockers: RuleName[], fewerGifts: number | null}

// An integer in [0, n)
export type Random = (n: number) => number

export type DrawOptions = {
    random?: Random
    // How many shuffles to try before searching (tests set 0 to exercise the
    // search).
    attempts?: number
    // How many steps the search may take before giving up.
    budget?: number
}

const cryptoRandom: Random = n => randomInt(n)

export function draw(input: DrawInput, options: DrawOptions = {}): DrawOutcome {
    const {random = cryptoRandom, attempts = 20_000, budget = 200_000} = options
    const ids = input.participantIds
    const n = ids.length
    if (n < 2 || n <= input.giftsEach) return {ok: false, reason: 'too-few'}

    const constraints = constraintsFor(input)
    const rounds = sample(n, constraints, random, attempts)
        ?? searchFor(n, constraints, random, budget)
    if (rounds) {
        return {ok: true, pairings: ids.map((giverId, g) => ({giverId, receiverIds: rounds.map(round => ids[round[g]])}))}
    }
    return {ok: false, reason: 'impossible', blockers: blockersFor(input, budget), fewerGifts: fewerGiftsFor(input, budget)}
}

type Constraints = {
    // allowed[g][r]: may g buy for r, by the pairwise rules?
    allowed: boolean[][]
    giftsEach: number
    noSwaps: boolean
    singleLoop: boolean
    // In a repair, pins[j][g]: who g buys for in round j, kept from before
    // whatever the rules say, or -1 to draw again. Null in a draw.
    pins: number[][] | null
}

function constraintsFor(input: DrawInput, pins: number[][] | null = null): Constraints {
    const index = new Map(input.participantIds.map((id, i) => [id, i]))
    const n = index.size
    const allowed = Array.from({length: n}, (_, g) => Array.from({length: n}, (_, r) => g !== r))
    for (const [a, b] of input.exclusions) {
        const ai = index.get(a)
        const bi = index.get(b)
        if (ai === undefined || bi === undefined) continue
        allowed[ai][bi] = false
        allowed[bi][ai] = false
    }
    for (const pairings of input.previous) {
        for (const {giverId, receiverIds} of pairings) {
            const g = index.get(giverId)
            for (const receiverId of receiverIds) {
                const r = index.get(receiverId)
                if (g !== undefined && r !== undefined) allowed[g][r] = false
            }
        }
    }
    return {allowed, giftsEach: input.giftsEach, noSwaps: input.noSwaps, singleLoop: input.singleLoop, pins}
}

const grid = (n: number) => Array.from({length: n}, () => new Array<boolean>(n).fill(false))

const pinned = ({pins}: Constraints, j: number, g: number) => pins !== null && pins[j][g] !== -1

// Who buys for whom before anything's drawn: in a repair, those kept.
function startingUsed(constraints: Constraints, n: number): boolean[][] {
    const used = grid(n)
    for (const round of constraints.pins ?? []) round.forEach((r, g) => { if (r !== -1) used[g][r] = true })
    return used
}

// How many more each giver is to buy for, and each receiver to be bought
// for, in the rounds from `from` on (less any kept).
function slotsFrom(constraints: Constraints, n: number, from: number): {need: number[], capacity: number[]} {
    const need = new Array<number>(n).fill(0)
    const capacity = new Array<number>(n).fill(0)
    for (let j = from; j < constraints.giftsEach; j++) {
        const received = new Array<boolean>(n).fill(false)
        for (let g = 0; g < n; g++) if (pinned(constraints, j, g)) received[constraints.pins![j][g]] = true
        for (let i = 0; i < n; i++) {
            if (!pinned(constraints, j, i)) need[i]++
            if (!received[i]) capacity[i]++
        }
    }
    return {need, capacity}
}

// Is the round one loop through everyone?
function oneLoop(round: number[]): boolean {
    let at = 0
    for (let step = 1; step < round.length; step++) {
        at = round[at]
        if (at === 0) return false
    }
    return true
}

// May g buy for r in another round, given used[g][r]: who already buys for
// whom in the rounds so far?
const open = ({allowed, noSwaps}: Constraints, used: boolean[][], g: number, r: number) =>
    allowed[g][r] && !used[g][r] && !(noSwaps && used[r][g])

// Could each giver buy for need[g] more people, each bought for by at most
// capacity[r] more, given those so far? (By counts alone: whether the
// rounds can be laid out as loops, or without swaps between two people both
// new, isn't checked. A flow, by augmenting paths: at most a few dozen
// people, so it's quick.)
function roomFor(constraints: Constraints, used: boolean[][], {need, capacity}: {need: number[], capacity: number[]}): boolean {
    const n = used.length
    const flow = grid(n)
    const into = new Array<number>(n).fill(0)
    function augment(g: number, seenGiver: boolean[], seen: boolean[]): boolean {
        seenGiver[g] = true
        for (let r = 0; r < n; r++) {
            if (seen[r] || flow[g][r] || !open(constraints, used, g, r)) continue
            seen[r] = true
            if (into[r] < capacity[r]) {
                flow[g][r] = true
                into[r]++
                return true
            }
            for (let other = 0; other < n; other++) {
                if (flow[other][r] && !seenGiver[other] && augment(other, seenGiver, seen)) {
                    flow[other][r] = false
                    flow[g][r] = true
                    return true
                }
            }
        }
        return false
    }
    for (let g = 0; g < n; g++) {
        for (let k = 0; k < need[g]; k++) {
            if (!augment(g, new Array<boolean>(n).fill(false), new Array<boolean>(n).fill(false))) return false
        }
    }
    return true
}

// Does round j (round[g] the receiver for giver g) fit, given the rounds
// before it? (Those kept aren't held to the rules, only those drawn.)
function fits(round: number[], j: number, used: boolean[][], constraints: Constraints): boolean {
    const n = round.length
    for (let g = 0; g < n; g++) {
        if (pinned(constraints, j, g)) continue
        const r = round[g]
        if (!open(constraints, used, g, r)) return false
        if (constraints.noSwaps && round[r] === g) return false
    }
    return !constraints.singleLoop || oneLoop(round)
}

function shuffled(n: number, random: Random): number[] {
    const items = Array.from({length: n}, (_, i) => i)
    for (let i = n - 1; i > 0; i--) {
        const j = random(i + 1)
        ;[items[i], items[j]] = [items[j], items[i]]
    }
    return items
}

function shuffledRound(n: number, constraints: Constraints, j: number, random: Random): number[] {
    // In a repair, those kept, and the rest at random: every way of
    // finishing it equally likely
    if (constraints.pins) {
        const round = [...constraints.pins[j]]
        const kept = new Set(round)
        const receivers = Array.from({length: n}, (_, r) => r).filter(r => !kept.has(r))
        const order = shuffled(receivers.length, random)
        let next = 0
        for (let g = 0; g < n; g++) if (round[g] === -1) round[g] = receivers[order[next++]]
        return round
    }
    if (!constraints.singleLoop) return shuffled(n, random)
    // A random order, each buying for the next: every loop equally likely
    // (each comes up once for each of its n rotations).
    const order = shuffled(n, random)
    const round = new Array<number>(n)
    for (let i = 0; i < n; i++) round[order[i]] = order[(i + 1) % n]
    return round
}

function sample(n: number, constraints: Constraints, random: Random, attempts: number): number[][] | null {
    const {giftsEach} = constraints
    // (no point shuffling if someone hasn't enough people they may buy for)
    if (!roomFor(constraints, startingUsed(constraints, n), slotsFrom(constraints, n, 0))) return null
    // (with more than one round, a round that keeps missing may be because
    // of those before it, so after a while it starts again)
    const perRound = giftsEach === 1 ? attempts : Math.ceil(attempts / 10)
    let left = attempts
    while (left > 0) {
        const rounds: number[][] = []
        const used = startingUsed(constraints, n)
        while (rounds.length < giftsEach && left > 0) {
            let found: number[] | null = null
            for (let tries = 0; tries < perRound && left > 0 && !found; tries++, left--) {
                const round = shuffledRound(n, constraints, rounds.length, random)
                if (fits(round, rounds.length, used, constraints)) found = round
            }
            if (!found) break
            rounds.push(found)
            found.forEach((r, g) => { used[g][r] = true })
        }
        if (rounds.length === giftsEach) return rounds
    }
    return null
}

class GaveUp extends Error {}

// Depth-first, a round at a time, taking the giver with fewest options
// first, and dropping any branch that leaves the rest of the givers in the
// round no way to all be matched, or the rounds after it no room.
// Shuffles the options with random, or takes them in order without it.
// In a repair, starts from those kept.
function search(n: number, constraints: Constraints, random: Random | null, budget: number): number[][] | null {
    const {giftsEach, singleLoop} = constraints
    const rounds = Array.from({length: giftsEach}, (_, j) => constraints.pins ? [...constraints.pins[j]] : new Array<number>(n).fill(-1))
    const taken = rounds.map(round => {
        const row = new Array<boolean>(n).fill(false)
        for (const r of round) if (r !== -1) row[r] = true
        return row
    })
    const keptIn = rounds.map(round => round.filter(r => r !== -1).length)
    // used[g][r]: does g buy for r, in any round so far (or kept)?
    const used = startingUsed(constraints, n)
    let steps = 0

    const free = (j: number, g: number, r: number) => !taken[j][r] && open(constraints, used, g, r)
    const may = (j: number, g: number, r: number) => free(j, g, r) && !(singleLoop && closesShortLoop(rounds[j], g, r))

    // Would g → r close a loop that leaves people out?
    function closesShortLoop(round: number[], g: number, r: number): boolean {
        let at = r
        let length = 1
        while (round[at] !== -1 && at !== g) {
            at = round[at]
            length++
        }
        return at === g && length < n
    }

    // Can every giver in round j still without a receiver get one? (Kuhn's
    // augmenting paths; at most a few dozen people, so it's quick.)
    function matchable(j: number): boolean {
        const givers: number[] = []
        for (let g = 0; g < n; g++) if (rounds[j][g] === -1) givers.push(g)
        const matchOf = new Array<number>(n).fill(-1)
        function augment(g: number, seen: boolean[]): boolean {
            for (let r = 0; r < n; r++) {
                if (seen[r] || !free(j, g, r)) continue
                seen[r] = true
                if (matchOf[r] === -1 || augment(matchOf[r], seen)) {
                    matchOf[r] = g
                    return true
                }
            }
            return false
        }
        return givers.every(g => augment(g, new Array<boolean>(n).fill(false)))
    }

    function step(j: number, assigned: number): boolean {
        if (++steps > budget) throw new GaveUp()
        if (assigned === n) {
            // (no short loop can close through a new pair, but those kept
            // could make one between them)
            if (singleLoop && constraints.pins && !oneLoop(rounds[j])) return false
            if (j + 1 === giftsEach) return true
            return roomFor(constraints, used, slotsFrom(constraints, n, j + 1)) && step(j + 1, keptIn[j + 1])
        }
        let giver = -1
        let options: number[] = []
        for (let g = 0; g < n; g++) {
            if (rounds[j][g] !== -1) continue
            const mine: number[] = []
            for (let r = 0; r < n; r++) if (may(j, g, r)) mine.push(r)
            if (mine.length === 0) return false
            if (giver === -1 || mine.length < options.length) {
                giver = g
                options = mine
            }
        }
        if (random) options = shuffled(options.length, random).map(i => options[i])
        for (const r of options) {
            rounds[j][giver] = r
            taken[j][r] = true
            used[giver][r] = true
            if (matchable(j) && step(j, assigned + 1)) return true
            rounds[j][giver] = -1
            taken[j][r] = false
            used[giver][r] = false
        }
        return false
    }

    return step(0, keptIn[0]) ? rounds : null
}

function searchFor(n: number, constraints: Constraints, random: Random | null, budget: number): number[][] | null {
    try {
        return search(n, constraints, random, budget)
    } catch (error) {
        if (error instanceof GaveUp) return null
        throw error
    }
}

const possible = (input: DrawInput, budget: number, pins: number[][] | null = null) =>
    searchFor(input.participantIds.length, constraintsFor(input, pins), null, budget) !== null

// The rules that make any difference to these people
function rulesInPlay(input: DrawInput): RuleName[] {
    const ids = new Set(input.participantIds)
    const inDraw = (a: string, b: string) => ids.has(a) && ids.has(b)
    const active: [RuleName, boolean][] = [
        ['exclusions', input.exclusions.some(([a, b]) => inDraw(a, b))],
        ['avoidRecentDraws', input.previous.some(pairings => pairings.some(p => p.receiverIds.some(r => inDraw(p.giverId, r))))],
        ['noSwaps', input.noSwaps],
        ['singleLoop', input.singleLoop],
    ]
    return active.filter(([, on]) => on).map(([rule]) => rule)
}

function without(input: DrawInput, rules: RuleName[]): DrawInput {
    const relaxed = {...input}
    for (const rule of rules) {
        if (rule === 'exclusions') relaxed.exclusions = []
        if (rule === 'avoidRecentDraws') relaxed.previous = []
        if (rule === 'noSwaps') relaxed.noSwaps = false
        if (rule === 'singleLoop') relaxed.singleLoop = false
    }
    return relaxed
}

// Which rules, each dropped on its own, would let a draw through?
function blockersFor(input: DrawInput, budget: number): RuleName[] {
    return rulesInPlay(input).filter(rule => possible(without(input, [rule]), budget))
}

// With more than one each, the most each could buy for instead, if any.
function fewerGiftsFor(input: DrawInput, budget: number): number | null {
    for (let giftsEach = input.giftsEach - 1; giftsEach >= 1; giftsEach--) {
        if (possible({...input, giftsEach}, budget)) return giftsEach
    }
    return null
}

export type RepairInput = DrawInput & {
    // participantIds: everyone staying in the draw.
    // The draw as it was, round by round (each giver's first receiver,
    // their second…), whoever's leaving included.
    current: Pairing[]
    // Who has opened theirs, and so is kept as they are if at all possible
    opened: string[]
}

export type RepairOutcome =
    // changed: those who'd opened theirs and now have someone else.
    // unkept: the rules that couldn't all be kept for those drawn again.
    | {ok: true, pairings: Pairing[], changed: string[], unkept: RuleName[]}
    | {ok: false, reason: 'too-few'}
    // (only if the search gives up, there being always a draw of no rules)
    | {ok: false, reason: 'impossible'}

// The rules a repair would rather keep, weighted so that it would sooner
// drop all the lesser ones than one greater: a couple never buying for each
// other above all, then not repeating, then no swaps, then one loop.
const importance: Record<RuleName, number> = {exclusions: 8, avoidRecentDraws: 4, noSwaps: 2, singleLoop: 1}

// Sets of rules to drop, the least to lose first, starting with none.
function droppable(rules: RuleName[]): RuleName[][] {
    const sets = Array.from({length: 2 ** rules.length}, (_, mask) => rules.filter((_, i) => mask & (1 << i)))
    const weight = (set: RuleName[]) => set.reduce((sum, rule) => sum + importance[rule], 0)
    return sets.toSorted((a, b) => weight(a) - weight(b))
}

// After someone's taken out of a draw: everyone who's opened theirs kept,
// and everyone else drawn again, with the rules if they can be. Only if
// that can't be done even with no rules at all (someone who's opened theirs
// was the only one left for someone, say) does it let go of those who've
// opened theirs, one at a time, at random, until it can: first whoever was
// buying for whoever's leaving (letting go of the others they had), then
// anyone else.
export function repair(input: RepairInput, options: DrawOptions = {}): RepairOutcome {
    const {random = cryptoRandom, attempts = 20_000, budget = 200_000} = options
    const ids = input.participantIds
    const n = ids.length
    const k = input.giftsEach
    if (n < 2 || n <= k) return {ok: false, reason: 'too-few'}

    const index = new Map(ids.map((id, i) => [id, i]))
    const before = new Map(input.current.map(p => [p.giverId, p.receiverIds]))
    const opened = ids.filter(id => input.opened.includes(id))
    // Those to let go of, if it comes to it: first whoever was buying for
    // whoever's leaving, whose is changing anyway, then the rest
    const affected = (id: string) => before.get(id)?.some(r => !index.has(r)) ?? true
    const inTurn = (some: string[]) => shuffled(some.length, random).map(i => some[i])
    const lettingGo = [...inTurn(opened.filter(affected)), ...inTurn(opened.filter(id => !affected(id)))]
    const sets = droppable(rulesInPlay(input))

    for (let released = 0; released <= lettingGo.length; released++) {
        const kept = new Set(lettingGo.slice(released))
        const pins = Array.from({length: k}, (_, j) => ids.map(giverId => {
            if (!kept.has(giverId)) return -1
            const receiver = before.get(giverId)?.[j]
            return receiver === undefined ? -1 : index.get(receiver) ?? -1
        }))
        if (!possible(without(input, sets.at(-1)!), budget, pins)) continue
        for (const unkept of sets) {
            const constraints = constraintsFor(without(input, unkept), pins)
            const rounds = sample(n, constraints, random, attempts) ?? searchFor(n, constraints, random, budget)
            if (!rounds) continue
            const pairings = ids.map((giverId, g) => ({giverId, receiverIds: rounds.map(round => ids[round[g]])}))
            const same = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id))
            const changed = pairings
                .filter(p => opened.includes(p.giverId) && !same(p.receiverIds, before.get(p.giverId) ?? []))
                .map(p => p.giverId)
            return {ok: true, pairings, changed, unkept}
        }
    }
    return {ok: false, reason: 'impossible'}
}
