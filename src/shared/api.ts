// The API's request and response shapes, shared by the Lambda and the web app.
//
// Naming: a Group is what the site calls "a Secret Santa" (the family's,
// the office's), its People are the names in the hat, and each Draw (2026,
// 2027…) pairs some of them up, giver → receiver (or receivers, when
// each buys for more than one). The site never calls a
// person "a Secret Santa", since that could mean either end of a pairing.

export type Rules = {
    // Pairs of people who never draw each other, either way round (couples).
    exclusions: [string, string][]
    // Nobody gets the person they had in any of the last this many draws.
    avoidRecentDraws: number
    // If A buys for B, B doesn't buy for A.
    noSwaps: boolean
    // Everyone in one chain, A → B → C → … → A, rather than little closed
    // circles.
    singleLoop: boolean
}

export const defaultRules: Rules = {
    exclusions: [],
    avoidRecentDraws: 1,
    noSwaps: false,
    singleLoop: false,
}

export type RuleName = 'exclusions' | 'avoidRecentDraws' | 'noSwaps' | 'singleLoop'

export type Person = {
    id: string
    name: string
    // Removed people stay on record for past draws.
    active: boolean
}

export type DrawStatus = 'pending' | 'drawn'

// Roughly what to spend on each person: a whole amount, in one of
// `currencies`.
export type Budget = {amount: number, currency: Currency}

// (the ones the organiser can pick from; the site's mostly used in the UK)
export const currencies = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD'] as const
export type Currency = typeof currencies[number]

// What everyone taking part is told about a draw, whenever the organiser
// likes, before names are drawn or after.
export type DrawDetails = {
    budget: Budget | null
    // The day presents are swapped: a calendar date, "2026-12-25", in no
    // time zone (Christmas Day is Christmas Day wherever you are).
    giftDay: string | null
    // From the organiser, to everyone in the draw: where, when, any theme.
    message: string | null
}

export const noDetails: DrawDetails = {budget: null, giftDay: null, message: null}

export type Pairing = {giverId: string, receiverIds: string[]}

export type Draw = DrawDetails & {
    id: string
    name: string
    status: DrawStatus
    participantIds: string[]
    // How many people each buys for
    giftsEach: number
    // Who has looked, not who they got.
    revealedIds: string[]
    // From then on everyone can see every pairing. ISO instant, or null for
    // never.
    resultsVisibleFrom: string | null
    createdAt: string
    drawnAt: string | null
    // Only once resultsVisibleFrom has passed. Nobody, the organiser
    // included, can see a pairing before then but its giver.
    results: Pairing[] | null
}

export type Group = {
    id: string
    name: string
    // Whoever started it, who's always one of its people. Null for those
    // started before it was asked, until the organiser says who they are.
    organiserId: string | null
    people: Person[]
    rules: Rules
    // Newest first
    draws: Draw[]
    createdAt: string
}

export type Session = {token: string, expiresAt: string}

// organiser: their name, put in the hat first; people: everyone else's
export type CreateGroupRequest = {name: string, adminPassword: string, organiser: string, people: string[]}
export type CreateGroupResponse = {group: Group, session: Session}
export type LoginRequest = {password: string}
export type UpdateGroupRequest = {name?: string, rules?: Rules, organiserId?: string}
export type AddPersonRequest = {name: string}
export type UpdatePersonRequest = {name?: string, active?: boolean}
export type CreateDrawRequest = Partial<DrawDetails> & {name: string, participantIds: string[], giftsEach?: number, resultsVisibleFrom: string | null}
export type UpdateDrawRequest = Partial<DrawDetails> & {name?: string, participantIds?: string[], giftsEach?: number, resultsVisibleFrom?: string | null}
export type RevealRequest = {personId: string, deviceToken: string}
// changedAt: when who it's for last changed, after it was opened, because
// someone was taken out of the draw. Null if it hasn't.
export type RevealResponse = {receivers: {id: string, name: string}[], revealedAt: string, changedAt: string | null}
// warning: the rules that couldn't all be kept for those drawn again, in
// words, if any
export type RemoveFromDrawResponse = {group: Group, warning: string | null}

export type ErrorCode =
    | 'bad-request'
    | 'unauthorized'
    | 'not-found'
    | 'conflict'
    | 'already-revealed'
    | 'one-per-device'
    | 'draw-impossible'
    | 'locked'
    | 'rate-limited'
    | 'too-large'
    | 'server-error'

export type ApiError = {
    error: ErrorCode
    message: string
    // For draw-impossible: the rules that, each dropped on its own, would
    // make a draw possible. Empty if no single one would.
    blockers?: RuleName[]
}

// The header admin requests carry their session token in. Not Authorization:
// CloudFront signs its requests to the Lambda with that.
export const adminTokenHeader = 'x-admin-token'
