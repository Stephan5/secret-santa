import type {DrawRecord, GroupAggregate, GroupRecord} from './store.ts'

// Reads what `aws dynamodb scan --table-name secret-santa --output json`
// writes, the whole of the old DynamoDB table, into groups, for import.ts
// to put in SQLite. Self-contained (no AWS SDK) so it outlives the table.
//
// The table had one partition a group, items told apart by their sort key:
//
//   pk G#<group>   sk GROUP                 name, organiser, password hash, rules…
//                  sk PERSON#<person>       name, active
//                  sk DRAW#<draw>           name, status, participants, budget…
//                  sk PAIR#<draw>#<giver>   receivers, revealedAt, deviceHash, changedAt
//   pk S#<token hash>  sk SESSION           admin sessions
//   pk C#<key>         sk COUNTER           rate limit counters
//
// Sessions and counters aren't brought over: a session lasts 12 hours (the
// organiser just signs in again) and a counter one.
//
// Nulls weren't stored, so an absent attribute is null here. Items from
// before each could buy for more than one have no giftsEach on a draw (one,
// then) and a single receiverId on a pairing; groups from before the
// organiser was asked for have no organiserId; draws from before they had a
// budget, a gift day and a message have none.

// DynamoDB's typed JSON: {"S": "…"}, {"N": "1"}, {"L": [...]}, and so on.
export type AttributeValue = {S?: string, N?: string, BOOL?: boolean, NULL?: boolean, L?: AttributeValue[], M?: Record<string, AttributeValue>,
    SS?: string[], NS?: string[]}
type Item = Record<string, unknown>

export function unmarshall(value: AttributeValue): unknown {
    if (value.S !== undefined) return value.S
    if (value.N !== undefined) return Number(value.N)
    if (value.BOOL !== undefined) return value.BOOL
    if (value.NULL) return null
    if (value.L) return value.L.map(unmarshall)
    if (value.M) return unmarshallItem(value.M)
    if (value.SS) return [...value.SS]
    if (value.NS) return value.NS.map(Number)
    throw new Error(`can't read attribute ${JSON.stringify(value)}`)
}

const unmarshallItem = (item: Record<string, AttributeValue>): Item =>
    Object.fromEntries(Object.entries(item).map(([name, value]) => [name, unmarshall(value)]))

const orNull = <T>(value: unknown) => (value ?? null) as T | null

export function groupsFromScan(scan: {Items: Record<string, AttributeValue>[]}): GroupAggregate[] {
    const partitions = new Map<string, Item[]>()
    for (const item of scan.Items.map(unmarshallItem)) {
        const pk = item.pk as string
        if (!pk.startsWith('G#')) continue
        const id = pk.slice(2)
        partitions.set(id, [...(partitions.get(id) ?? []), item])
    }

    const groups: GroupAggregate[] = []
    for (const [id, items] of partitions) {
        const of = (prefix: string) => items
            .filter(item => (item.sk as string).startsWith(prefix))
            // (in sort key order, as DynamoDB gave them)
            .sort((a, b) => (a.sk as string).localeCompare(b.sk as string))
        const groupItem = items.find(item => item.sk === 'GROUP')
        if (!groupItem) throw new Error(`group ${id} has items but no GROUP item`)
        groups.push({
            group: {
                id,
                name: groupItem.name as string,
                adminPasswordHash: groupItem.adminPasswordHash as string,
                organiserId: orNull(groupItem.organiserId),
                rules: groupItem.rules as GroupRecord['rules'],
                createdAt: groupItem.createdAt as string,
                failedLogins: (groupItem.failedLogins as number | undefined) ?? 0,
                lockedUntil: orNull(groupItem.lockedUntil),
            },
            people: of('PERSON#').map(item => ({
                id: item.id as string,
                name: item.name as string,
                active: item.active as boolean,
                createdAt: item.createdAt as string,
            })),
            draws: of('DRAW#').map(item => ({
                id: item.id as string,
                name: item.name as string,
                status: item.status as DrawRecord['status'],
                participantIds: item.participantIds as string[],
                giftsEach: (item.giftsEach as number | undefined) ?? 1,
                resultsVisibleFrom: orNull(item.resultsVisibleFrom),
                createdAt: item.createdAt as string,
                drawnAt: orNull(item.drawnAt),
                budget: orNull(item.budget),
                giftDay: orNull(item.giftDay),
                message: orNull(item.message),
            })),
            pairings: of('PAIR#').map(item => ({
                drawId: item.drawId as string,
                giverId: item.giverId as string,
                receiverIds: (item.receiverIds as string[] | undefined) ?? [item.receiverId as string],
                revealedAt: orNull(item.revealedAt),
                deviceHash: orNull(item.deviceHash),
                changedAt: orNull(item.changedAt),
            })),
        })
    }
    return groups
}
