import {
    adminTokenHeader,
    currencies,
    defaultRules,
    type Budget,
    type DrawDetails,
    type CreateGroupResponse,
    type RemoveFromDrawResponse,
    type RevealResponse,
    type Rules,
    type Session,
} from '../shared/api.ts'
import {limits} from '../shared/limits.ts'
import {draw as drawNames, repair, type Random} from './draw.ts'
import {badRequest, conflict, errorResponse, HttpError, json, notFound, type ApiRequest, type ApiResponse} from './http.ts'
import {defaultPasswordCost, hashPassword, newGroupId, newId, newToken, sha256, verifyPassword, type PasswordCost} from './secrets.ts'
import {ConflictError, type DrawRecord, type GroupAggregate, type PersonRecord, type Store} from './store/store.ts'
import * as check from './validate.ts'
import {groupView, impossibleMessage, unkeptMessage} from './views.ts'

// The API: routes, and what each one does. Pure apart from the store, the
// clock and the randomness, which are passed in, so the tests can run it
// whole against the in-memory store.

export type AppOptions = {
    store: Store
    now?: () => Date
    passwordCost?: PasswordCost
    random?: Random
    // New groups an address can create an hour
    groupsPerHour?: number
}

export type App = (request: ApiRequest) => Promise<ApiResponse>

const sessionHours = 12
// Wrong admin passwords in a row before a group's admin is locked, and for
// how long
const maxFailedLogins = 10
const lockMinutes = 15
const maxBodyBytes = 32 * 1024
const minDeviceToken = 16

type Context = {
    request: ApiRequest
    params: Record<string, string>
    body: Record<string, unknown>
    now: Date
}

type Handler = (context: Context) => Promise<ApiResponse>

export function createApp(options: AppOptions): App {
    const {store, now = () => new Date(), passwordCost = defaultPasswordCost, random, groupsPerHour = 10} = options

    async function load(groupId: string): Promise<GroupAggregate> {
        const aggregate = await store.getGroup(groupId)
        if (!aggregate) throw notFound("There's no Secret Santa at this link.")
        return aggregate
    }

    const view = async (groupId: string, at: Date): Promise<ApiResponse> => json(200, groupView(await load(groupId), at))

    async function createSession(groupId: string, at: Date): Promise<Session> {
        const token = newToken()
        const expiresAt = new Date(at.getTime() + sessionHours * 3_600_000).toISOString()
        await store.putSession({tokenHash: sha256(token), groupId, expiresAt})
        return {token, expiresAt}
    }

    // Whether the request carries a live admin session for the group.
    async function signedIn({request, params, now: at}: Context): Promise<boolean> {
        const token = request.headers[adminTokenHeader]
        const session = token ? await store.getSession(sha256(token)) : null
        return !!session && session.groupId === params.groupId && new Date(session.expiresAt) > at
    }

    // The group, if the request carries a live admin session for it.
    async function admin(context: Context): Promise<GroupAggregate> {
        if (!await signedIn(context)) throw new HttpError(401, 'unauthorized', 'Your organiser session has run out. Sign in again.')
        return load(context.params.groupId)
    }

    function findDraw(aggregate: GroupAggregate, drawId: string): DrawRecord {
        const found = aggregate.draws.find(d => d.id === drawId)
        if (!found) throw notFound("That draw doesn't exist.")
        return found
    }

    function findPerson(aggregate: GroupAggregate, personId: string): PersonRecord {
        const found = aggregate.people.find(p => p.id === personId)
        if (!found) throw notFound("That person isn't in this Secret Santa.")
        return found
    }

    // Who to ask: the organiser, by name if they've given it
    const organiserOf = (aggregate: GroupAggregate) =>
        aggregate.people.find(p => p.id === aggregate.group.organiserId)?.name ?? 'the group organiser'

    const anyoneLooked = (aggregate: GroupAggregate, drawId: string) =>
        aggregate.pairings.some(p => p.drawId === drawId && p.revealedAt)

    // The pairings of the last few draws (as many as the rules say to
    // avoid repeating) other than this one, drawn before `before` if given.
    const previousFor = (aggregate: GroupAggregate, draw: DrawRecord, before?: string) => aggregate.draws
        .filter(d => d.id !== draw.id && d.status === 'drawn' && d.drawnAt && (!before || d.drawnAt < before))
        .toSorted((a, b) => b.drawnAt!.localeCompare(a.drawnAt!))
        .slice(0, aggregate.group.rules.avoidRecentDraws)
        .map(d => aggregate.pairings.filter(p => p.drawId === d.id))

    // A list of people's names for a new group: unique, and each valid.
    function names(value: unknown): string[] {
        const list = check.array(value, 'People', limits.peoplePerGroup).map(name => check.text(name, 'A name', limits.personName))
        const duplicate = list.find((name, i) => list.findIndex(other => check.sameName(other, name)) !== i)
        if (duplicate) throw badRequest(`${duplicate} is in the hat twice.`)
        return list
    }

    function checkNameFree(aggregate: GroupAggregate, name: string, exceptId?: string) {
        const clash = aggregate.people.find(p => p.active && p.id !== exceptId && check.sameName(p.name, name))
        if (clash) throw conflict(`There's already someone called ${clash.name}.`)
    }

    function checkDrawNameFree(aggregate: GroupAggregate, name: string, exceptId?: string) {
        if (aggregate.draws.some(d => d.id !== exceptId && check.sameName(d.name, name))) {
            throw conflict(`There's already a draw called ${name}.`)
        }
    }

    function participants(aggregate: GroupAggregate, value: unknown): string[] {
        const ids = check.array(value, 'Participants', limits.peoplePerGroup)
        if (ids.some(id => typeof id !== 'string')) throw badRequest('Participants must be a list of ids.')
        const unique = [...new Set(ids as string[])]
        for (const id of unique) {
            const person = findPerson(aggregate, id)
            if (!person.active) throw badRequest(`${person.name} has been taken out of the hat.`)
        }
        if (unique.length < 2) throw badRequest('A draw needs at least two people.')
        return unique
    }

    // (checked against how many are in the draw only when it's drawn, so
    // taking someone out of the hat isn't held up by it)
    const giftsEach = (value: unknown) => check.int(value, 'How many each buys for', 1, limits.giftsEach)

    function budget(value: unknown): Budget | null {
        if (value === null) return null
        const body = check.object(value)
        return {
            amount: check.int(body.amount, 'The budget', 1, limits.budget),
            currency: check.oneOf(body.currency, 'The currency', currencies),
        }
    }

    // The details given in a request, each left undefined if not given
    const details = (body: Record<string, unknown>): {[K in keyof DrawDetails]: DrawDetails[K] | undefined} => ({
        budget: body.budget === undefined ? undefined : budget(body.budget),
        giftDay: body.giftDay === undefined ? undefined : check.day(body.giftDay, 'The day presents are swapped'),
        message: body.message === undefined ? undefined : check.note(body.message, 'The message', limits.message),
    })

    function rules(aggregate: GroupAggregate, value: unknown): Rules {
        const body = check.object(value)
        const exclusions: [string, string][] = []
        for (const entry of check.array(body.exclusions, 'Exclusions', limits.exclusions)) {
            const pair = check.array(entry, 'An exclusion', 2)
            if (pair.length !== 2 || pair.some(id => typeof id !== 'string')) throw badRequest('An exclusion must be a pair of ids.')
            const [a, b] = pair as [string, string]
            findPerson(aggregate, a)
            findPerson(aggregate, b)
            if (a === b) throw badRequest("Someone can't be kept apart from themselves.")
            if (!exclusions.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) exclusions.push([a, b])
        }
        return {
            exclusions,
            avoidRecentDraws: check.int(body.avoidRecentDraws, 'Draws to avoid repeating', 0, limits.avoidRecentDraws),
            noSwaps: check.bool(body.noSwaps, 'No swaps'),
            singleLoop: check.bool(body.singleLoop, 'One big loop'),
        }
    }

    const routes: [string, string, Handler][] = [
        ['GET', '/api/health', async () => json(200, {ok: true})],

        ['POST', '/api/groups', async ({request, body, now: at}) => {
            const key = `create:${request.ip ?? 'unknown'}:${at.toISOString().slice(0, 13)}`
            if (await store.increment(key, new Date(at.getTime() + 3_600_000)) > groupsPerHour) {
                throw new HttpError(429, 'rate-limited', "That's a lot of new Secret Santas. Try again in an hour.")
            }
            const name = check.text(body.name, 'The name', limits.groupName)
            const adminPassword = check.password(body.adminPassword, 'The password', limits.passwordMin, limits.passwordMax)
            // (the organiser first, always in the hat)
            const people = names([check.text(body.organiser, 'Your name', limits.personName), ...check.array(body.people ?? [], 'People', limits.peoplePerGroup - 1)])
            const createdAt = at.toISOString()
            // (each a millisecond apart, so they keep the order they were given in)
            const records = people.map((personName, i): PersonRecord => ({
                id: newId(), name: personName, active: true, createdAt: new Date(at.getTime() + i).toISOString(),
            }))
            const group = {
                id: newGroupId(),
                name,
                organiserId: records[0].id,
                adminPasswordHash: await hashPassword(adminPassword, passwordCost),
                rules: defaultRules,
                createdAt,
                failedLogins: 0,
                lockedUntil: null,
            }
            await store.createGroup(group, records)
            const response: CreateGroupResponse = {
                group: groupView({group, people: records, draws: [], pairings: []}, at),
                session: await createSession(group.id, at),
            }
            return json(201, response)
        }],

        ['GET', '/api/groups/:groupId', async ({params, now: at}) => view(params.groupId, at)],

        ['POST', '/api/groups/:groupId/sessions', async ({params, body, now: at}) => {
            const {group} = await load(params.groupId)
            if (group.lockedUntil && new Date(group.lockedUntil) > at) {
                const minutes = Math.ceil((new Date(group.lockedUntil).getTime() - at.getTime()) / 60_000)
                throw new HttpError(429, 'locked', `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`)
            }
            const given = typeof body.password === 'string' ? body.password : ''
            if (!await verifyPassword(given, group.adminPasswordHash)) {
                const failedLogins = group.failedLogins + 1
                await store.updateGroup(group.id, failedLogins >= maxFailedLogins
                    ? {failedLogins: 0, lockedUntil: new Date(at.getTime() + lockMinutes * 60_000).toISOString()}
                    : {failedLogins})
                throw new HttpError(401, 'unauthorized', "That's not the password.")
            }
            if (group.failedLogins > 0 || group.lockedUntil) await store.updateGroup(group.id, {failedLogins: 0, lockedUntil: null})
            return json(201, await createSession(group.id, at))
        }],

        ['DELETE', '/api/groups/:groupId/sessions', async ({request}) => {
            const token = request.headers[adminTokenHeader]
            if (token) await store.deleteSession(sha256(token))
            return json(204, undefined)
        }],

        // Checks a session is still good, for the admin page to know whether
        // to ask for the password.
        ['GET', '/api/groups/:groupId/sessions/current', async context => {
            await admin(context)
            return json(200, {ok: true})
        }],

        ['PATCH', '/api/groups/:groupId', async context => {
            const aggregate = await admin(context)
            const {body} = context
            let organiserId: string | undefined
            if (body.organiserId !== undefined) {
                if (typeof body.organiserId !== 'string') throw badRequest('The organiser must be an id.')
                const person = findPerson(aggregate, body.organiserId)
                if (!person.active) throw badRequest(`${person.name} has been taken out of the hat, so can't organise.`)
                organiserId = person.id
            }
            await store.updateGroup(aggregate.group.id, {
                name: body.name === undefined ? undefined : check.text(body.name, 'The name', limits.groupName),
                organiserId,
                rules: body.rules === undefined ? undefined : rules(aggregate, body.rules),
            })
            return view(aggregate.group.id, context.now)
        }],

        ['POST', '/api/groups/:groupId/people', async context => {
            const aggregate = await admin(context)
            const name = check.text(context.body.name, 'The name', limits.personName)
            checkNameFree(aggregate, name)
            if (aggregate.people.filter(p => p.active).length >= limits.peoplePerGroup) {
                throw badRequest(`The hat holds at most ${limits.peoplePerGroup} names.`)
            }
            if (aggregate.people.length >= limits.peoplePerGroup * 2) {
                throw badRequest('This Secret Santa has had too many people through it. Start a new one.')
            }
            await store.addPerson(aggregate.group.id, {id: newId(), name, active: true, createdAt: context.now.toISOString()})
            return view(aggregate.group.id, context.now)
        }],

        ['PATCH', '/api/groups/:groupId/people/:personId', async context => {
            const aggregate = await admin(context)
            const {body, params} = context
            const person = findPerson(aggregate, params.personId)
            const name = body.name === undefined ? undefined : check.text(body.name, 'The name', limits.personName)
            const active = body.active === undefined ? undefined : check.bool(body.active, 'Active')
            const restoring = active === true && !person.active
            // (a removed person can share a name; one in the hat, or coming back to it, can't)
            if ((active ?? person.active) && (name !== undefined || restoring)) {
                checkNameFree(aggregate, name ?? person.name, person.id)
            }
            if (active === false && person.id === aggregate.group.organiserId) {
                throw conflict(`${person.name}'s organising, so stays in the hat. Make someone else the organiser first.`)
            }
            if (active === false) {
                const inPending = aggregate.draws.find(d => d.status === 'pending' && d.participantIds.includes(person.id))
                if (inPending) throw conflict(`Take ${person.name} out of the ${inPending.name} draw first.`)
            }
            if (restoring && aggregate.people.filter(p => p.active).length >= limits.peoplePerGroup) {
                throw badRequest(`The hat holds at most ${limits.peoplePerGroup} names.`)
            }
            await store.updatePerson(aggregate.group.id, person.id, {name, active})
            return view(aggregate.group.id, context.now)
        }],

        ['POST', '/api/groups/:groupId/draws', async context => {
            const aggregate = await admin(context)
            const {body} = context
            if (aggregate.draws.length >= limits.drawsPerGroup) throw badRequest(`A Secret Santa can have at most ${limits.drawsPerGroup} draws.`)
            const name = check.text(body.name, 'The name', limits.drawName)
            checkDrawNameFree(aggregate, name)
            const given = details(body)
            await store.createDraw(aggregate.group.id, {
                budget: given.budget ?? null,
                giftDay: given.giftDay ?? null,
                message: given.message ?? null,
                id: newId(),
                name,
                status: 'pending',
                participantIds: participants(aggregate, body.participantIds),
                giftsEach: giftsEach(body.giftsEach ?? 1),
                resultsVisibleFrom: check.instant(body.resultsVisibleFrom ?? null, 'Results visible from'),
                createdAt: context.now.toISOString(),
                drawnAt: null,
            })
            return view(aggregate.group.id, context.now)
        }],

        ['PATCH', '/api/groups/:groupId/draws/:drawId', async context => {
            const aggregate = await admin(context)
            const {body, params} = context
            const found = findDraw(aggregate, params.drawId)
            const name = body.name === undefined ? undefined : check.text(body.name, 'The name', limits.drawName)
            if (name !== undefined) checkDrawNameFree(aggregate, name, found.id)
            let participantIds: string[] | undefined
            if (body.participantIds !== undefined) {
                if (found.status !== 'pending') throw conflict('Names have been drawn, so who takes part is set. Undo the draw to change it.')
                participantIds = participants(aggregate, body.participantIds)
            }
            let gifts: number | undefined
            if (body.giftsEach !== undefined) {
                if (found.status !== 'pending') throw conflict('Names have been drawn, so how many each buys for is set. Undo the draw to change it.')
                gifts = giftsEach(body.giftsEach)
            }
            const resultsVisibleFrom = body.resultsVisibleFrom === undefined
                ? undefined
                : check.instant(body.resultsVisibleFrom, 'Results visible from')
            // (the details, like the name and the results date, can change
            // whenever: before names are drawn or after)
            await store.updateDraw(aggregate.group.id, found.id, found.status, {name, participantIds, giftsEach: gifts, resultsVisibleFrom, ...details(body)})
            return view(aggregate.group.id, context.now)
        }],

        ['DELETE', '/api/groups/:groupId/draws/:drawId', async context => {
            const aggregate = await admin(context)
            const found = findDraw(aggregate, context.params.drawId)
            if (anyoneLooked(aggregate, found.id)) throw conflict("Someone has already opened theirs, so this draw can't be deleted.")
            const giverIds = found.status === 'drawn' ? found.participantIds : []
            await store.deleteDraw(aggregate.group.id, found.id, giverIds)
            return view(aggregate.group.id, context.now)
        }],

        // Draws names, or draws them again if nobody has looked yet.
        ['POST', '/api/groups/:groupId/draws/:drawId/run', async context => {
            const aggregate = await admin(context)
            const found = findDraw(aggregate, context.params.drawId)
            if (anyoneLooked(aggregate, found.id)) throw conflict("Someone has already opened theirs, so names can't be drawn again.")
            const {rules: groupRules} = aggregate.group
            const outcome = drawNames({
                participantIds: found.participantIds,
                giftsEach: found.giftsEach,
                exclusions: groupRules.exclusions,
                noSwaps: groupRules.noSwaps,
                singleLoop: groupRules.singleLoop,
                previous: previousFor(aggregate, found),
            }, {random})
            if (!outcome.ok) {
                if (outcome.reason === 'too-few') {
                    const n = found.participantIds.length
                    throw badRequest(n < 2
                        ? 'A draw needs at least two people.'
                        : `With ${n} people in the draw, each can buy for at most ${n - 1}.`)
                }
                throw new HttpError(422, 'draw-impossible', impossibleMessage(outcome.blockers, outcome.fewerGifts), outcome.blockers)
            }
            await store.saveDraw(aggregate.group.id, found.id, found.status, context.now.toISOString(), outcome.pairings)
            return view(aggregate.group.id, context.now)
        }],

        ['POST', '/api/groups/:groupId/draws/:drawId/undo', async context => {
            const aggregate = await admin(context)
            const found = findDraw(aggregate, context.params.drawId)
            if (found.status !== 'drawn') throw conflict("Names haven't been drawn yet.")
            if (anyoneLooked(aggregate, found.id)) throw conflict("Someone has already opened theirs, so the draw can't be undone.")
            await store.undoDraw(aggregate.group.id, found.id, found.participantIds)
            return view(aggregate.group.id, context.now)
        }],

        ['POST', '/api/groups/:groupId/draws/:drawId/reveal', async context => {
            const {params, body, now: at} = context
            const aggregate = await load(params.groupId)
            const found = findDraw(aggregate, params.drawId)
            if (found.status !== 'drawn') throw conflict("Names haven't been drawn yet.")
            if (typeof body.personId !== 'string' || !found.participantIds.includes(body.personId)) {
                throw notFound("That person isn't in this draw.")
            }
            const person = findPerson(aggregate, body.personId)
            const deviceToken = check.text(body.deviceToken, 'The device token', 200, {min: minDeviceToken})
            const deviceHash = sha256(deviceToken)
            // One name a device, so nobody opens theirs and then someone
            // else's (the organiser too: to try it out, a private window is
            // a new device). A name it already has, it can always see again;
            // one opened elsewhere, the store turns away.
            const inDraw = aggregate.pairings.filter(p => p.drawId === found.id)
            const unopened = !inDraw.find(p => p.giverId === person.id)?.revealedAt
            const openedHere = inDraw.find(p => p.giverId !== person.id && p.revealedAt && p.deviceHash === deviceHash)
            // Who's asking, as far as can be told, for what to tell them: the
            // organiser, if they're signed in or it's their name they've
            // chosen, who can reset it themselves; anyone else, who asks them.
            // (Not whoever opened the name a device has: whoever's holding it
            // now could be anyone.)
            const isOrganiser = (id: string) => id === aggregate.group.organiserId
            const organiserHere = await signedIn(context)
            const resetIt = organiserHere ? 'reset it on the organiser page'
                : isOrganiser(person.id) ? 'sign in as the organiser and reset it'
                : `ask ${organiserOf(aggregate)} to reset it`
            if (unopened && openedHere) {
                const theirs = aggregate.people.find(p => p.id === openedHere.giverId)?.name ?? 'someone else'
                throw new HttpError(409, 'one-per-device', organiserHere && isOrganiser(openedHere.giverId)
                    ? "This device has already opened yours, and each device can only open one name."
                    : `This device has already opened ${theirs}'s, and each device can only open one name. If that wasn't you, ${resetIt}, then choose yours.`)
            }
            const result = await store.reveal(aggregate.group.id, found.id, person.id, deviceHash, at.toISOString())
            if (result.outcome === 'elsewhere') {
                throw new HttpError(409, 'already-revealed', isOrganiser(person.id)
                    ? `Someone's already opened yours on another device. If that wasn't you, ${resetIt}.`
                    : `Someone's already opened ${person.name}'s on another device. If that wasn't ${person.name}, ${resetIt}.`)
            }
            if (result.outcome === 'missing') throw notFound("That person isn't in this draw.")
            const receivers = result.pairing.receiverIds.map(id => findPerson(aggregate, id))
            const response: RevealResponse = {
                receivers: receivers.map(({id, name}) => ({id, name})),
                revealedAt: result.pairing.revealedAt!,
                changedAt: result.pairing.changedAt ?? null,
            }
            return json(200, response)
        }],

        ['POST', '/api/groups/:groupId/draws/:drawId/people/:personId/reset', async context => {
            const aggregate = await admin(context)
            const found = findDraw(aggregate, context.params.drawId)
            const person = findPerson(aggregate, context.params.personId)
            if (found.status !== 'drawn' || !found.participantIds.includes(person.id)) throw notFound(`${person.name} isn't in this draw.`)
            await store.resetReveal(aggregate.group.id, found.id, person.id)
            return view(aggregate.group.id, context.now)
        }],

        // Takes someone out of a draw that's been drawn, without drawing it
        // all again: everyone who's opened theirs keeps who they've got,
        // bar whoever was buying for them, and everyone else is drawn again
        // (repair, in draw.ts). The rules are kept if they can be, and if
        // they can't, it goes ahead anyway and says which weren't. Nothing
        // in the response says whose changed: the organiser asks everyone
        // who's opened theirs to look again.
        ['DELETE', '/api/groups/:groupId/draws/:drawId/people/:personId', async context => {
            const aggregate = await admin(context)
            const found = findDraw(aggregate, context.params.drawId)
            const person = findPerson(aggregate, context.params.personId)
            if (!found.participantIds.includes(person.id)) throw notFound(`${person.name} isn't in this draw.`)
            if (found.status !== 'drawn') throw conflict("Names haven't been drawn yet: untick them instead.")
            const staying = found.participantIds.filter(id => id !== person.id)
            const inDraw = aggregate.pairings.filter(p => p.drawId === found.id)
            const {rules: groupRules} = aggregate.group
            const outcome = repair({
                participantIds: staying,
                giftsEach: found.giftsEach,
                exclusions: groupRules.exclusions,
                noSwaps: groupRules.noSwaps,
                singleLoop: groupRules.singleLoop,
                previous: previousFor(aggregate, found, found.drawnAt ?? undefined),
                current: inDraw,
                opened: inDraw.filter(p => p.revealedAt).map(p => p.giverId),
            }, {random})
            if (!outcome.ok) {
                const n = staying.length
                throw conflict(outcome.reason === 'impossible'
                    ? "Couldn't find a way to take them out. Try again, or undo the draw."
                    : n < 2
                        ? `Without ${person.name} there'd be nobody left to buy for. Delete the draw instead.`
                        : `Without ${person.name} there'd be ${n} left, too few for each to buy for ${found.giftsEach}.`)
            }
            // (only those whose receivers are different, or in another order)
            const pairings = outcome.pairings.flatMap(({giverId, receiverIds}) => {
                const was = inDraw.find(p => p.giverId === giverId)!
                if (receiverIds.join() === was.receiverIds.join()) return []
                return [{giverId, receiverIds, revealedAt: was.revealedAt, changed: outcome.changed.includes(giverId)}]
            })
            await store.removeFromDraw(aggregate.group.id, found.id, {
                personId: person.id,
                expectedParticipantIds: found.participantIds,
                participantIds: staying,
                pairings,
                now: context.now.toISOString(),
            })
            const response: RemoveFromDrawResponse = {
                group: groupView(await load(aggregate.group.id), context.now),
                warning: outcome.unkept.length ? unkeptMessage(outcome.unkept) : null,
            }
            return json(200, response)
        }],
    ]

    const compiled = routes.map(([method, pattern, handler]) => ({method, segments: pattern.split('/'), handler}))

    function route(method: string, path: string): {handler: Handler, params: Record<string, string>} | 'wrong-method' | null {
        const segments = path.replace(/\/+$/, '').split('/')
        let pathMatched = false
        for (const candidate of compiled) {
            if (candidate.segments.length !== segments.length) continue
            const params: Record<string, string> = {}
            const matches = candidate.segments.every((segment, i) => {
                if (segment.startsWith(':')) {
                    if (!segments[i]) return false
                    params[segment.slice(1)] = decodeURIComponent(segments[i])
                    return true
                }
                return segment === segments[i]
            })
            if (!matches) continue
            pathMatched = true
            if (candidate.method === method) return {handler: candidate.handler, params}
        }
        return pathMatched ? 'wrong-method' : null
    }

    return async request => {
        try {
            const found = route(request.method.toUpperCase(), request.path)
            if (found === null) throw notFound('No such endpoint.')
            if (found === 'wrong-method') throw new HttpError(405, 'bad-request', 'Method not allowed.')
            if (request.body && Buffer.byteLength(request.body) > maxBodyBytes) {
                throw new HttpError(413, 'too-large', 'That request is too large.')
            }
            let body: Record<string, unknown> = {}
            if (request.body) {
                try {
                    body = check.object(JSON.parse(request.body))
                } catch (error) {
                    if (error instanceof HttpError) throw error
                    throw badRequest("That request isn't valid JSON.")
                }
            }
            return await found.handler({request, params: found.params, body, now: now()})
        } catch (error) {
            if (error instanceof HttpError) return errorResponse(error)
            if (error instanceof ConflictError) {
                return errorResponse(conflict('Something changed while you were doing that. Reload the page and try again.'))
            }
            console.error(error)
            return errorResponse(new HttpError(500, 'server-error', 'Something went wrong. Try again in a moment.'))
        }
    }
}
