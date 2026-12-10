import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react'
import {currencies, type Currency, type Draw, type DrawDetails, type Group, type Person, type Rules} from '../../shared/api.ts'
import {limits} from '../../shared/limits.ts'
import {adminApi, adminSession, api, ApiFailure, type AdminApi} from '../api.ts'
import {CopyLink} from '../components/CopyLink.tsx'
import {ErrorNote, Loading, Page} from '../components/Page.tsx'
import {formatDay, formatFrom, guessCurrency, listOf, planOf, plural} from '../format.ts'
import {navigate, paths} from '../router.ts'
import {Link} from '../components/Link.tsx'
import {Snowdrift} from '../components/Snowdrift.tsx'
import {moveSnow} from '../snow.ts'
import {local} from '../storage.ts'
import {NotFound} from './Home.tsx'

// The organiser's page: the names in the hat, the rules, and the draws.
// Nothing here shows who has whom: the organiser sees only who has looked,
// like everyone else, until a draw's results date.

export function Admin({groupId}: {groupId: string}) {
    const [token, setToken] = useState(() => adminSession.get(groupId))
    const [group, setGroup] = useState<Group | null>(null)
    const [failure, setFailure] = useState<ApiFailure | null>(null)

    const signedOut = useCallback(() => {
        adminSession.clear(groupId)
        setToken(null)
    }, [groupId])

    useEffect(() => {
        api.getGroup(groupId).then(setGroup, error => setFailure(error as ApiFailure))
    }, [groupId])

    // (a session from earlier may have run out)
    useEffect(() => {
        if (token) adminApi(groupId, token).check().catch(error => { if ((error as ApiFailure).status === 401) signedOut() })
    }, [groupId, token, signedOut])

    if (failure?.status === 404) return <NotFound message={failure.message} />
    if (failure) return <Page><ErrorNote message={failure.message} /></Page>
    if (!group) return <Page><Loading /></Page>
    if (!token) return <SignIn group={group} onSignedIn={t => { adminSession.set(groupId, t); setToken(t) }} />

    return <Organiser group={group} setGroup={setGroup} client={adminApi(groupId, token)} signedOut={signedOut} />
}

function SignIn({group, onSignedIn}: {group: Group, onSignedIn: (token: string) => void}) {
    const [password, setPassword] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    async function submit(event: FormEvent) {
        event.preventDefault()
        setBusy(true)
        setError(null)
        try {
            onSignedIn((await api.signIn(group.id, password)).token)
        } catch (failure) {
            setError(failure instanceof ApiFailure ? failure.message : 'Something went wrong.')
            setBusy(false)
        }
    }

    return (
        <Page title={group.name}>
            <h1>{group.name}</h1>
            <form className="card stack" onSubmit={submit}>
                <Snowdrift ledge="sign-in" />
                <label className="field">
                    <span className="label">Organiser password</span>
                    <input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" autoFocus />
                </label>
                <ErrorNote message={error} />
                <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            </form>
            <p className="organiser-link"><Link href={paths.group(group.id)}>Not organising? Find out who you're buying for</Link></p>
        </Page>
    )
}

// Runs an organiser's action, keeping the group it returns, and its error
// (or signing out if the session's run out).
function useAction(setGroup: (group: Group) => void, signedOut: () => void) {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    async function act(action: () => Promise<Group>): Promise<boolean> {
        setBusy(true)
        setError(null)
        try {
            setGroup(await action())
            return true
        } catch (failure) {
            if (failure instanceof ApiFailure && failure.status === 401) signedOut()
            setError(failure instanceof ApiFailure ? failure.message : 'Something went wrong.')
            return false
        } finally {
            setBusy(false)
        }
    }
    return {act, busy, error, setError}
}

type SectionProps = {group: Group, setGroup: (group: Group) => void, client: AdminApi, signedOut: () => void}

// The organiser's page's sections: where each is in the address, and its name
const sections = [['draws', 'Draws'], ['people', 'People'], ['rules', 'Rules'], ['settings', 'Name & organiser']] as const
type Section = typeof sections[number][0]

function Organiser(props: SectionProps) {
    const {group, client, signedOut} = props
    const link = `${location.origin}${paths.group(group.id)}`
    // Who was last taken out of a drawn draw, from the names in the hat or
    // the draw itself, to say on the draw what to do next (here, not in the
    // draw's card, which starts afresh when who's in it changes)
    const [removals, setRemovals] = useState<Removal[]>([])
    // Which section's showing: kept in the address, to come back to
    const [open, setOpen] = useState<Section>(() => sections.find(([id]) => `#${id}` === location.hash)?.[0] ?? 'draws')
    function choose(id: Section) {
        setOpen(id)
        history.replaceState(history.state, '', `#${id}`)
    }

    async function signOut() {
        await client.signOut().catch(() => {})
        signedOut()
        navigate(paths.group(group.id))
    }

    return (
        <Page title={`${group.name}`} wide>
            <header className="group-head">
                <p className="eyebrow">Organiser</p>
                <h1>{group.name}</h1>
            </header>

            <section className="card stack">
                <Snowdrift ledge="share-link" />
                <h2>Send everyone this link</h2>
                <CopyLink url={link} />
                <p className="hint">
                    Anyone with the link can open a name, so only send it to the people taking part.
                </p>
                <ShareMessage key={group.draws.at(0)?.id ?? 'none'} group={group} link={link} />
            </section>

            {/* (a list of its sections down the side, as on GitHub's settings,
                 or across the top where there isn't room, and the one chosen) */}
            <div className="admin-panels">
                <nav className="admin-nav" aria-label="Sections">
                    <ul>
                        {sections.map(([id, name]) => (
                            <li key={id}>
                                <a href={`#${id}`} className="admin-nav-item" aria-current={id === open ? 'page' : undefined}
                                    onClick={event => { event.preventDefault(); choose(id) }}>{name}</a>
                            </li>
                        ))}
                    </ul>
                </nav>
                <div className="admin-section">
                    {open === 'draws' && <Draws {...props} removals={removals} onRemoved={setRemovals} />}
                    {open === 'people' && <People {...props} onRemoved={setRemovals} />}
                    {open === 'rules' && <RulesSection {...props} />}
                    {open === 'settings' && (
                        // (its name and who's organising, each changed in its row)
                        <section className="card stack">
                            <Snowdrift ledge="settings" />
                            <h2>Name &amp; organiser</h2>
                            <ul className="people settings">
                                <GroupName {...props} />
                                <OrganisedBy {...props} />
                            </ul>
                        </section>
                    )}
                </div>
            </div>

            <p className="organiser-link">
                <Link href={paths.group(group.id)}>See the page everyone else sees</Link>
                {' · '}
                <button type="button" className="link-button" onClick={signOut}>Sign out</button>
            </p>
        </Page>
    )
}

// A message to send everyone with the link, for the group chat: made up
// from the latest draw's details, and changed here as the organiser likes
// before they copy it (the change kept on this device, for that draw,
// until they start again; keyed on the draw, so another starts afresh).
// A change is kept with the message as it was made then, so that if the
// details change after it, it can say so.
type Edited = {text: string, from: string | null}

function ShareMessage({group, link}: {group: Group, link: string}) {
    const draw = group.draws.at(0)
    const key = `santa.share.${group.id}.${draw?.id ?? 'none'}`
    const made = inviteText(group, draw, link)
    const [edited, setEdited] = useState(() => readEdited(local.get(key)))
    const [copied, setCopied] = useState(false)
    const box = useRef<HTMLTextAreaElement>(null)
    const text = edited?.text ?? made
    const changed = edited !== null && edited.text !== made
    // (last changed before the budget or the day did)
    const stale = changed && edited.from !== made

    function edit(value: string) {
        const next = {text: value, from: made}
        setEdited(next)
        local.set(key, JSON.stringify(next))
    }

    function startAgain() {
        setEdited(null)
        local.remove(key)
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(text)
            setCopied(true)
            setTimeout(() => setCopied(false), 2500)
        } catch {
            // (no clipboard: select it for copying by hand)
            box.current?.select()
        }
    }

    return (
        // (no class name with "share" in it: ad blockers' social lists hide
        // .share-message, and others like it, as share buttons)
        <details>
            <summary>Or copy a message to send with it</summary>
            <div className="stack">
                <textarea ref={box} value={text} onChange={e => edit(e.target.value)} rows={9}
                    aria-label="Message to send everyone" />
                {changed && !edited.text.includes(link) && (
                    <p className="warning">The link's not in it any more: put it back, or start again.</p>
                )}
                {stale && (
                    <p className="warning">
                        The draw's details have changed since you last changed this. Start again to pick them up, or
                        change them here.
                    </p>
                )}
                <div className="row">
                    <button type="button" className="button button-primary" onClick={copy}>
                        <span className="swap">
                            <span className={copied ? 'swap-off' : undefined}>Copy message</span>
                            <span className={copied ? undefined : 'swap-off'}>Copied</span>
                        </span>
                    </button>
                    {changed && (
                        <button type="button" className="button button-quiet" onClick={startAgain}>Start again</button>
                    )}
                </div>
                <p className="hint">
                    Change it as you like. It picks up the budget and the day from the latest draw, until you change it.
                </p>
            </div>
        </details>
    )
}

// (a change kept from before there was more to it than the text: as if
// made to nothing in particular)
function readEdited(stored: string | null): Edited | null {
    if (stored === null) return null
    try {
        const parsed = JSON.parse(stored) as Partial<Edited>
        if (typeof parsed.text === 'string') return {text: parsed.text, from: typeof parsed.from === 'string' ? parsed.from : null}
    } catch {
        // (not JSON: the text itself)
    }
    return {text: stored, from: null}
}

// The message to send everyone, as it starts: what it is, how many each is
// buying for, the budget and the day (as the group page says them) if
// they're set, and what to do with the link.
function inviteText(group: Group, draw: Draw | undefined, link: string): string {
    const drawn = draw?.status === 'drawn'
    const lines = [`Ho ho ho! ${drawn ? 'Names have now been drawn' : 'Names are going in the hat'} for ${santaOf(group.name)} 🎁`]
    const plan = draw && [
        draw.giftsEach > 1 && `You're each buying for ${draw.giftsEach} people.`,
        planOf(draw, draw.giftsEach, text => text)?.join(''),
    ].filter(Boolean).join(' ')
    if (plan) lines.push('', plan)
    lines.push(
        '',
        `${drawn ? 'Open' : "Once they're drawn, open"} this link and pick your name to see who you're buying for. Each can only be opened once, so no peeking.`,
        link,
    )
    return lines.join('\n')
}

// Who's organising: always someone in the hat, who everyone's told to ask
// when something's wrong, and who signs the message on each draw. Handed to
// someone else here. (Asked for, for those started before it was.)
function OrganisedBy({group, setGroup, client, signedOut}: SectionProps) {
    const organiser = group.people.find(p => p.id === group.organiserId) ?? null
    const [choosing, setChoosing] = useState(false)
    const [chosen, setChosen] = useState('')
    const {act, busy, error} = useAction(setGroup, signedOut)
    const active = group.people.filter(p => p.active)

    if (organiser && !choosing) {
        return (
            <li>
                <span className="setting"><span className="hint">Organiser</span><span className="person-name">{organiser.name}</span></span>
                <button type="button" className="key" aria-label="Change organiser" onClick={() => { setChosen(organiser.id); setChoosing(true) }}>Change</button>
            </li>
        )
    }
    return (
        <li>
            <form className="row-edit" onSubmit={async event => {
                event.preventDefault()
                if (await act(() => client.setOrganiser(chosen))) setChoosing(false)
            }}>
                <label className="setting">
                    <span className="hint">
                        {organiser
                            ? 'Organiser'
                            : "Who's organising? Everyone will see it, so they know who to ask."}
                    </span>
                    <select className="row-input" value={chosen} onChange={e => setChosen(e.target.value)} required aria-label="Organiser">
                        <option value="">Choose…</option>
                        {active.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                </label>
                <span className="actions">
                    <button type="submit" className="key" disabled={busy || !chosen}>Save</button>
                    {organiser && <button type="button" className="key" onClick={() => setChoosing(false)}>Cancel</button>}
                </span>
                <ErrorNote message={error} />
            </form>
        </li>
    )
}

// "the Smith family Secret Santa", from "Smith family", "The Smith family"
// or "Smith family Secret Santa" alike
function santaOf(name: string): string {
    const bare = name.trim().replace(/^the\s+/i, '')
    return /secret santa/i.test(bare) ? `the ${bare}` : `the ${bare} Secret Santa`
}

function GroupName({group, setGroup, client, signedOut}: SectionProps) {
    const [editing, setEditing] = useState(false)
    const [name, setName] = useState(group.name)
    const {act, busy, error} = useAction(setGroup, signedOut)

    if (!editing) {
        return (
            <li>
                <span className="setting"><span className="hint">Name</span><span className="person-name">{group.name}</span></span>
                <button type="button" className="key" aria-label="Rename the Secret Santa" onClick={() => { setName(group.name); setEditing(true) }}>Rename</button>
            </li>
        )
    }
    return (
        <li>
            <form className="row-edit" onSubmit={async event => {
                event.preventDefault()
                if (await act(() => client.rename(name))) setEditing(false)
            }}>
                <label className="setting">
                    <span className="hint">Name</span>
                    <input className="row-input" value={name} onChange={e => setName(e.target.value)} maxLength={limits.groupName} required autoFocus />
                </label>
                <span className="actions">
                    <button type="submit" className="key" disabled={busy}>Save</button>
                    <button type="button" className="key" onClick={() => setEditing(false)}>Cancel</button>
                </span>
                <ErrorNote message={error} />
            </form>
        </li>
    )
}

// The draws still to be drawn someone's in, which they'd block if they left
// the hat but not those, and the drawn ones they're in that are still going
// (their results not out yet), that could do without them.
function drawsWith(group: Group, person: Person) {
    const theirs = group.draws.filter(d => d.participantIds.includes(person.id))
    return {
        pending: theirs.filter(d => d.status === 'pending'),
        drawn: theirs.filter(d => d.status === 'drawn' && d.results === null && canTakeOut(d)),
    }
}

// (leaving at least two, and more than each buys for)
const canTakeOut = (draw: Draw) => draw.participantIds.length - 1 >= Math.max(2, draw.giftsEach + 1)

function People({group, setGroup, client, signedOut, onRemoved}: SectionProps & {onRemoved: (removals: Removal[]) => void}) {
    const [name, setName] = useState('')
    const [renaming, setRenaming] = useState<{id: string, name: string} | null>(null)
    // Someone in a draw that's been drawn, whose organiser's being asked
    // whether to take them out of that too
    const [leaving, setLeaving] = useState<string | null>(null)
    const {act, busy, error} = useAction(setGroup, signedOut)
    const active = group.people.filter(p => p.active)
    const removed = group.people.filter(p => !p.active)

    // Out of the hat, and of any draw still to be drawn, and of those drawn
    // given.
    async function remove(person: Person, fromDrawn: Draw[]) {
        const {pending} = drawsWith(group, person)
        const done = await act(async () => {
            for (const draw of pending) {
                await client.updateDraw(draw.id, {participantIds: draw.participantIds.filter(id => id !== person.id)})
            }
            const removals: Removal[] = []
            for (const draw of fromDrawn) {
                const {warning} = await client.removeFromDraw(draw.id, person.id)
                removals.push({drawId: draw.id, name: person.name, warning})
            }
            if (removals.length) onRemoved(removals)
            return client.updatePerson(person.id, {active: false})
        })
        if (done) setLeaving(null)
    }

    // In a drawn draw, asks (in the list) whether to take them out of that
    // too; otherwise, just checks about any still to be drawn.
    function startRemoving(person: Person) {
        const {pending, drawn} = drawsWith(group, person)
        if (drawn.length) {
            setLeaving(person.id)
            return
        }
        if (pending.length && !confirm(`${person.name} is in the ${listOf(pending.map(d => d.name))} draw, which hasn't been drawn yet. Take them out of that too?`)) return
        void remove(person, [])
    }

    return (
        <section className="card stack">
            <Snowdrift ledge="names" />
            <h2>People</h2>
            {active.length === 0 && <p className="muted">Nobody yet.</p>}
            <ul className="people">
                {active.map(person => (
                    <li key={person.id}>
                        {renaming?.id === person.id ? (
                            <form className="row-edit" onSubmit={async event => {
                                event.preventDefault()
                                if (await act(() => client.updatePerson(person.id, {name: renaming.name}))) setRenaming(null)
                            }}>
                                <input className="row-input" value={renaming.name} onChange={e => setRenaming({id: person.id, name: e.target.value})}
                                    maxLength={limits.personName} required aria-label={`New name for ${person.name}`} autoFocus />
                                <span className="actions">
                                    <button type="submit" className="key" disabled={busy}>Save</button>
                                    <button type="button" className="key" onClick={() => setRenaming(null)}>Cancel</button>
                                </span>
                            </form>
                        ) : (
                            <>
                                {person.id === group.organiserId ? (
                                    // (the badge going under the name, short of room, not the keys)
                                    <span className="person-label">
                                        <span className="person-name">{person.name}</span>
                                        <span className="badge badge-organiser">Organiser</span>
                                    </span>
                                ) : <span className="person-name">{person.name}</span>}
                                <span className="actions">
                                    <button type="button" className="key" onClick={() => setRenaming({id: person.id, name: person.name})}>Rename</button>
                                    {/* (the organiser stays in the hat, unless someone else takes
                                        over: a blank the button's size keeps their Rename in line) */}
                                    {person.id !== group.organiserId ? (
                                        <button type="button" className="key key-red" onClick={() => startRemoving(person)} disabled={busy || leaving === person.id}
                                            aria-label={`Take ${person.name} out of the hat`}>Take out</button>
                                    ) : <span className="key key-blank" aria-hidden="true">Take out</span>}
                                </span>
                                {leaving === person.id && <Leaving person={person} draws={drawsWith(group, person)} busy={busy}
                                    onChoose={fromDrawn => remove(person, fromDrawn)} onCancel={() => setLeaving(null)} />}
                            </>
                        )}
                    </li>
                ))}
            </ul>
            <form className="inline-form" onSubmit={async event => {
                event.preventDefault()
                if (await act(() => client.addPerson(name))) setName('')
            }}>
                <input value={name} onChange={e => setName(e.target.value)} maxLength={limits.personName} required
                    placeholder="Marvin" aria-label="Name to add" />
                <button type="submit" className="button" disabled={busy}>Add</button>
            </form>
            <ErrorNote message={error} />
            {removed.length > 0 && (
                <details>
                    <summary className="muted">Taken out ({removed.length})</summary>
                    <ul className="people">
                        {removed.map(person => (
                            <li key={person.id}>
                                <span className="person-name muted">{person.name}</span>
                                <button type="button" className="key" disabled={busy}
                                    onClick={() => act(() => client.updatePerson(person.id, {active: true}))}>Put back</button>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>
    )
}

// Taking someone out of the hat who's in a draw that's been drawn and is
// still going: out of that too (whoever was buying for them getting someone
// else), or left in it, still buying and bought for this time.
function Leaving({person, draws, busy, onChoose, onCancel}: {person: Person, draws: {pending: Draw[], drawn: Draw[]}, busy: boolean, onChoose: (fromDrawn: Draw[]) => void, onCancel: () => void}) {
    const drawn = listOf(draws.drawn.map(d => d.name))
    const several = draws.drawn.length > 1
    const pending = listOf(draws.pending.map(d => d.name))
    return (
        <div className="leaving stack" role="group" aria-label={`Taking ${person.name} out`}>
            <p>
                {person.name} is in the {drawn} draw{several ? 's' : ''}, and names have already been drawn.
            </p>
            <p>
                Remove them from both the hat and the draw{several ? 's' : ''}, and whoever was buying for them will
                get someone else. Or take them out just going forward, and they'll stay in {drawn}.
                {draws.pending.length > 0 && ` Either way, they'll come out of the ${pending} draw, which hasn't been drawn yet.`}
            </p>
            <div className="row">
                <button type="button" className="button button-small button-primary" disabled={busy} onClick={() => onChoose(draws.drawn)}>
                    Remove from both
                </button>
                <button type="button" className="button button-small" disabled={busy} onClick={() => onChoose([])}>
                    Just going forward
                </button>
                <button type="button" className="button button-small button-quiet" disabled={busy} onClick={onCancel}>Cancel</button>
            </div>
        </div>
    )
}

function RulesSection({group, setGroup, client, signedOut}: SectionProps) {
    const {act, busy, error} = useAction(setGroup, signedOut)
    const [first, setFirst] = useState('')
    const [second, setSecond] = useState('')
    const {rules} = group
    const active = group.people.filter(p => p.active)
    const nameOf = (id: string) => group.people.find(p => p.id === id)?.name ?? 'Someone'
    const save = (changes: Partial<Rules>) => act(() => client.saveRules({...rules, ...changes}))

    return (
        <section className="card stack">
            <Snowdrift ledge="rules" />
            <h2>Rules</h2>

            <div className="field">
                <span className="label">Never draw each other</span>
                <span className="hint">Couples, usually. Either way round.</span>
                {rules.exclusions.length > 0 && (
                    <ul className="people">
                        {rules.exclusions.map(([a, b]) => (
                            <li key={`${a}-${b}`}>
                                <span className="person-name">{nameOf(a)} &amp; {nameOf(b)}</span>
                                <button type="button" className="key key-red" disabled={busy}
                                    aria-label={`Let ${nameOf(a)} and ${nameOf(b)} draw each other`}
                                    onClick={() => save({exclusions: rules.exclusions.filter(([x, y]) => !(x === a && y === b))})}>Remove</button>
                            </li>
                        ))}
                    </ul>
                )}
                <form className="pair-form" onSubmit={async event => {
                    event.preventDefault()
                    if (await save({exclusions: [...rules.exclusions, [first, second]]})) {
                        setFirst('')
                        setSecond('')
                    }
                }}>
                    <select value={first} onChange={e => setFirst(e.target.value)} required aria-label="First person">
                        <option value="">Someone…</option>
                        {active.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <span className="amp" aria-hidden="true">&amp;</span>
                    <select value={second} onChange={e => setSecond(e.target.value)} required aria-label="Second person">
                        <option value="">…and someone</option>
                        {active.filter(p => p.id !== first).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <button type="submit" className="button" disabled={busy || !first || !second}>Add</button>
                </form>
            </div>

            <label className="field">
                <span className="label">Don't repeat earlier draws</span>
                <span className="hint">Nobody gets someone they've bought for recently.</span>
                <select value={rules.avoidRecentDraws} disabled={busy}
                    onChange={e => save({avoidRecentDraws: Number(e.target.value)})}>
                    <option value={0}>Repeats are fine</option>
                    <option value={1}>Not the same as last time</option>
                    {Array.from({length: limits.avoidRecentDraws - 1}, (_, i) => i + 2).map(n => (
                        <option key={n} value={n}>Not the same as any of the last {n}</option>
                    ))}
                </select>
            </label>

            <label className="check">
                <input type="checkbox" checked={rules.noSwaps} disabled={busy} onChange={e => save({noSwaps: e.target.checked})} />
                <span>
                    <span className="label">No swaps</span>
                    <span className="hint">If Arthur buys for Ford, Ford doesn't buy for Arthur.</span>
                </span>
            </label>

            <label className="check">
                <input type="checkbox" checked={rules.singleLoop} disabled={busy} onChange={e => save({singleLoop: e.target.checked})} />
                <span>
                    <span className="label">One big loop</span>
                    <span className="hint">
                        Everyone in a single chain, each buying for the next, rather than little circles.
                        When everyone buys for more than one, each round of it is its own loop.
                    </span>
                </span>
            </label>
            <ErrorNote message={error} />
        </section>
    )
}

function nextDrawName(group: Group): string {
    let year = new Date().getFullYear()
    while (group.draws.some(d => d.name === String(year))) year++
    return String(year)
}

function Draws({removals, onRemoved, ...props}: SectionProps & {removals: Removal[], onRemoved: (removals: Removal[]) => void}) {
    const {group, setGroup, client, signedOut} = props
    const active = group.people.filter(p => p.active)
    const [creating, setCreating] = useState(group.draws.length === 0)
    const [name, setName] = useState(() => nextDrawName(group))
    // Who's been left out, so anyone put in the hat meanwhile is in
    const [leftOut, setLeftOut] = useState<Set<string>>(new Set())
    const chosen = new Set(active.filter(p => !leftOut.has(p.id)).map(p => p.id))
    const setChosen = (next: Set<string>) => setLeftOut(new Set(active.filter(p => !next.has(p.id)).map(p => p.id)))
    const [giftsEach, setGiftsEach] = useState(1)
    const [details, setDetails] = useState(() => newDetails(group))
    const {act, busy, error} = useAction(setGroup, signedOut)

    function startCreating() {
        setName(nextDrawName(group))
        setLeftOut(new Set())
        setGiftsEach(1)
        setDetails(newDetails(group))
        setCreating(true)
    }

    return (
        <section className="stack draws">
            <div className="title-row">
                <h2>Draws</h2>
                {!creating && <button type="button" className="button" onClick={startCreating}>New draw</button>}
            </div>
            {creating && (
                <form className="card stack" onSubmit={async event => {
                    event.preventDefault()
                    // (made and drawn in one go: if names can't be drawn, as the
                    // rules stand, it's not kept, and the form stays to change)
                    const created = await act(async () => {
                        const next = await client.createDraw({
                            name,
                            participantIds: active.filter(p => chosen.has(p.id)).map(p => p.id),
                            giftsEach,
                            ...fromForm(details),
                        })
                        const made = next.draws.find(draw => !group.draws.some(old => old.id === draw.id))
                        if (!made) return next
                        try {
                            const drawn = await client.runDraw(made.id)
                            // (the snow on the form staying on the draw it's become)
                            moveSnow('new-draw', `draw-${made.id}`)
                            return drawn
                        } catch (failure) {
                            await client.deleteDraw(made.id).catch(() => undefined)
                            throw failure
                        }
                    })
                    if (created) setCreating(false)
                }}>
                    <Snowdrift ledge="new-draw" />
                    <h3>New draw</h3>
                    <label className="field">
                        <span className="label">Name</span>
                        <input value={name} onChange={e => setName(e.target.value)} maxLength={limits.drawName} required />
                    </label>
                    <Participants people={active} chosen={chosen} onChange={setChosen} />
                    <GiftsEach value={giftsEach} onChange={setGiftsEach} people={chosen.size} />
                    <DetailsFields value={details} onChange={setDetails} giftsEach={giftsEach} />
                    <ErrorNote message={error} />
                    <div className="row">
                        <button type="submit" className="button button-primary" disabled={busy || chosen.size < 2 || giftsEach >= chosen.size}>Draw names</button>
                        {group.draws.length > 0 && <button type="button" className="button" onClick={() => setCreating(false)}>Cancel</button>}
                    </div>
                </form>
            )}
            {/* (keyed on what its form holds, so it starts afresh when that changes underneath it) */}
            {/* (the latest in full, the ones before it folded up) */}
            {group.draws.map((draw, i) => (
                <DrawCard key={`${draw.id} ${draw.status} ${draw.participantIds.join()} ${draw.giftsEach} ${draw.resultsVisibleFrom}`} {...props} draw={draw}
                    removal={removals.find(r => r.drawId === draw.id) ?? null} onRemoved={removal => onRemoved([removal])} folded={i > 0} />
            ))}
        </section>
    )
}

function Participants({people, chosen, onChange, disabled = false}: {people: Person[], chosen: Set<string>, onChange: (chosen: Set<string>) => void, disabled?: boolean}) {
    return (
        <fieldset className="field">
            <legend className="label">Who's in this draw</legend>
            <div className="checks">
                {people.map(person => (
                    <label key={person.id} className="chip-check">
                        <input type="checkbox" checked={chosen.has(person.id)} disabled={disabled} onChange={e => {
                            const next = new Set(chosen)
                            if (e.target.checked) next.add(person.id)
                            else next.delete(person.id)
                            onChange(next)
                        }} />
                        <span>{person.name}</span>
                    </label>
                ))}
            </div>
            {people.length < 2 && <span className="hint">Put at least two names in the hat first.</span>}
        </fieldset>
    )
}

// How many people each buys for: up to one fewer than are in the draw.
function GiftsEach({value, onChange, people, disabled = false}: {value: number, onChange: (value: number) => void, people: number, disabled?: boolean}) {
    return (
        <label className="field">
            <span className="label">Each person buys for</span>
            <select value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))}>
                {Array.from({length: limits.giftsEach}, (_, i) => i + 1).map(n => (
                    <option key={n} value={n} disabled={n >= people && n > 1}>{plural(n, 'person', 'people')}</option>
                ))}
            </select>
            {value > 1 && value >= people && <span className="hint">With {plural(people, 'person', 'people')} in the draw, everyone can buy for at most {Math.max(people - 1, 1)}.</span>}
        </label>
    )
}

// A draw's details as its form holds them, as typed, with when its results
// are shown: never, from the day after presents are swapped, or (for a draw
// from before that was the choice) whenever was set.
type Reveal = 'secret' | 'after' | 'kept'
type DetailsForm = {amount: string, currency: Currency, giftDay: string, message: string, reveal: Reveal, kept: string | null}
type DrawSettings = DrawDetails & {resultsVisibleFrom: string | null}

// The start of the day after a gift day, here (midnight, the organiser's
// time): when everyone's pairings are shown, if they're to be once
// presents are swapped
function dayAfter(giftDay: string): string {
    const [year, month, date] = giftDay.split('-').map(Number)
    return new Date(year, month - 1, date + 1).toISOString()
}

function toForm(draw: DrawSettings, currency: Currency = guessCurrency()): DetailsForm {
    const from = draw.resultsVisibleFrom
    return {
        amount: draw.budget ? String(draw.budget.amount) : '',
        currency: draw.budget?.currency ?? currency,
        giftDay: draw.giftDay ?? '',
        message: draw.message ?? '',
        reveal: from === null ? 'secret' : draw.giftDay && from === dayAfter(draw.giftDay) ? 'after' : 'kept',
        kept: from,
    }
}

// (an amount that isn't a whole number above nothing is no budget: the
// field won't let the form be sent with one. Shown the day after, the
// results follow the gift day, whenever it changes.)
function fromForm(form: DetailsForm): DrawSettings {
    const amount = Number(form.amount)
    return {
        budget: form.amount.trim() && Number.isInteger(amount) && amount > 0 ? {amount, currency: form.currency} : null,
        giftDay: form.giftDay || null,
        message: form.message.trim() || null,
        resultsVisibleFrom: form.reveal === 'after' && form.giftDay ? dayAfter(form.giftDay)
            : form.reveal === 'kept' ? form.kept
            : null,
    }
}

// A new draw's: the budget the last one had, if it had one (it's usually
// the same each year), its results kept secret, and nothing else.
const newDetails = (group: Group): DetailsForm =>
    toForm({budget: group.draws.at(0)?.budget ?? null, giftDay: null, message: null, resultsVisibleFrom: null})

// (as the symbol it's written with here: "£", "€", "US$")
function currencySymbol(currency: Currency): string {
    return new Intl.NumberFormat(undefined, {style: 'currency', currency}).formatToParts(0).find(part => part.type === 'currency')?.value ?? currency
}

// (Christmas Eve and Day this year, as the page loaded)
const christmasEve = `${new Date().getFullYear()}-12-24`
const christmasDay = `${new Date().getFullYear()}-12-25`

// What everyone in a draw is told about it, on the page they're sent: the
// budget, the day presents are swapped, and a message; and whether, once
// they have been, everyone's shown who had whom.
function DetailsFields({value, onChange, giftsEach, disabled = false}: {value: DetailsForm, onChange: (value: DetailsForm) => void, giftsEach: number, disabled?: boolean}) {
    // (no day, nothing to show the results after)
    const set = (changes: Partial<DetailsForm>) => {
        const next = {...value, ...changes}
        onChange(!next.giftDay && next.reveal === 'after' ? {...next, reveal: 'secret'} : next)
    }
    return (
        <>
            <fieldset className="field">
                <legend className="label">Budget</legend>
                <span className="hint">
                    Roughly what to spend{giftsEach > 1 ? ' on each present' : ''}. Leave it empty for no budget.
                </span>
                <span className="inline-form budget-input">
                    <select value={value.currency} disabled={disabled} onChange={e => set({currency: e.target.value as Currency})} aria-label="Currency">
                        {currencies.map(c => <option key={c} value={c}>{currencySymbol(c)}</option>)}
                    </select>
                    <input type="number" inputMode="numeric" min={1} max={limits.budget} step={1} value={value.amount} disabled={disabled}
                        onChange={e => set({amount: e.target.value})} placeholder="20" aria-label="Budget amount" />
                </span>
            </fieldset>
            <label className="field">
                <span className="label">Presents on</span>
                <span className="hint">The day everyone swaps presents.</span>
                <span className="inline-form">
                    <input type="date" value={value.giftDay} disabled={disabled} onChange={e => set({giftDay: e.target.value})} />
                    <button type="button" className="button button-small" disabled={disabled} onClick={() => set({giftDay: christmasEve})}>Christmas Eve</button>
                    <button type="button" className="button button-small" disabled={disabled} onClick={() => set({giftDay: christmasDay})}>Christmas Day</button>
                    {value.giftDay && <button type="button" className="button button-small" disabled={disabled} onClick={() => set({giftDay: ''})}>Clear</button>}
                </span>
            </label>
            <label className="field">
                <span className="label">Who had whom</span>
                <select value={value.reveal} disabled={disabled} onChange={e => set({reveal: e.target.value as Reveal})}>
                    <option value="secret">Keep it secret</option>
                    <option value="after" disabled={!value.giftDay}>Show everyone, once presents are swapped</option>
                    {value.kept && value.reveal === 'kept' && <option value="kept">Show everyone from {formatFrom(value.kept)}</option>}
                </select>
                <span className="hint">
                    {value.reveal === 'after' && value.giftDay
                        ? `Everyone will see the full draw results here from ${formatFrom(dayAfter(value.giftDay))}, the day after.`
                        : value.reveal === 'kept'
                            ? 'Everyone will see the full draw results here from then.'
                            : value.giftDay
                                ? 'Nobody will ever see the full draw results, you included.'
                                : 'Nobody will ever see the full draw results, you included. To show everyone once presents are swapped, say which day that is.'}
                </span>
            </label>
            <label className="field">
                <span className="label">Message for everyone</span>
                <span className="hint">Where and when you're meeting, a theme, anything else. Everyone sees it, before and after they open their name.</span>
                <textarea value={value.message} disabled={disabled} onChange={e => set({message: e.target.value})} rows={3}
                    maxLength={limits.message} placeholder="At Gran's on Christmas Eve, from 4. Something homemade, if you can." />
            </label>
        </>
    )
}

// A draw's details, changed whenever (before names are drawn or after),
// saved together. (Keyed by its draw on what's saved, so it starts afresh
// once they are.)
function DrawDetailsForm({draw, client, act, busy}: {draw: Draw, client: AdminApi, act: (action: () => Promise<Group>) => Promise<boolean>, busy: boolean}) {
    const [form, setForm] = useState(() => toForm(draw))
    const changed = JSON.stringify(fromForm(form)) !== JSON.stringify(fromForm(toForm(draw)))
    return (
        <form className="stack draw-details" aria-label={`Details for ${draw.name}`} onSubmit={event => {
            event.preventDefault()
            void act(() => client.updateDraw(draw.id, fromForm(form)))
        }}>
            <DetailsFields value={form} onChange={setForm} giftsEach={draw.giftsEach} disabled={busy} />
            {/* (there all along, not appearing as it's changed, so nothing moves) */}
            <button type="submit" className="button" disabled={busy || !changed}>Save details</button>
            {!changed && draw.results && <p className="hint">Everyone can see the full draw results now.</p>}
        </form>
    )
}

type Removal = {drawId: string, name: string, warning: string | null}

function DrawCard({group, setGroup, client, signedOut, draw, removal, onRemoved, folded}: SectionProps & {draw: Draw, removal: Removal | null, onRemoved: (removal: Removal) => void, folded: boolean}) {
    const {act, busy, error} = useAction(setGroup, signedOut)
    const [chosen, setChosen] = useState(() => new Set(draw.participantIds))
    const [giftsEach, setGiftsEach] = useState(draw.giftsEach)
    const personOf = (id: string) => group.people.find(p => p.id === id)
    const nameOf = (id: string) => personOf(id)?.name ?? 'Someone'
    const nobodyLooked = draw.revealedIds.length === 0
    const pending = draw.status === 'pending'
    // In a pending draw: everyone in the hat, and anyone in it who's since been taken out
    const choosable = group.people.filter(p => p.active || draw.participantIds.includes(p.id))
    const participantsChanged = pending && (chosen.size !== draw.participantIds.length || draw.participantIds.some(id => !chosen.has(id)))
    const giftsChanged = pending && giftsEach !== draw.giftsEach
    const changed = participantsChanged || giftsChanged

    // Someone dropping out, once names have been drawn: whoever was buying
    // for them gets someone else, and so may anyone who hasn't opened
    // theirs, but nobody else who has, unless there's no other way.
    async function takeOut(id: string) {
        const name = nameOf(id)
        if (!confirm(`Take ${name} out of the ${draw.name} draw? Whoever was buying for ${name} will get someone else. Nobody else who's opened theirs will, unless there's no other way.`)) return
        await act(async () => {
            const {group: next, warning} = await client.removeFromDraw(draw.id, id)
            onRemoved({drawId: draw.id, name, warning})
            return next
        })
    }

    const badge = (
        <span className={pending ? 'badge' : 'badge badge-drawn'}>
            {pending ? 'Not drawn yet' : `Drawn ${formatDay(draw.drawnAt!)}`}
        </span>
    )
    const body = (
        <>
            {pending ? (
                <>
                    <Participants people={choosable} chosen={chosen} onChange={setChosen} disabled={busy} />
                    <GiftsEach value={giftsEach} onChange={setGiftsEach} people={chosen.size} disabled={busy} />
                    {/* (there all along, so nothing moves as it's changed) */}
                    <button type="button" className="button" disabled={busy || !changed || chosen.size < 2 || giftsEach >= chosen.size}
                        onClick={() => act(() => client.updateDraw(draw.id, {
                            participantIds: participantsChanged ? [...chosen] : undefined,
                            giftsEach: giftsChanged ? giftsEach : undefined,
                        }))}>
                        Save changes
                    </button>
                    <div className="row">
                        <button type="button" className="button button-primary" disabled={busy || changed}
                            onClick={() => act(() => client.runDraw(draw.id))}>Draw names</button>
                        <button type="button" className="button button-quiet" disabled={busy}
                            onClick={() => confirm(`Delete the ${draw.name} draw?`) && act(() => client.deleteDraw(draw.id))}>Delete</button>
                    </div>
                </>
            ) : (
                <>
                    <p>
                        {draw.revealedIds.length} of {plural(draw.participantIds.length, 'person', 'people')} have opened theirs.
                        {draw.giftsEach > 1 && ` Everyone's buying for ${draw.giftsEach}.`}
                    </p>
                    <ul className="people">
                        {draw.participantIds.map(id => {
                            const looked = draw.revealedIds.includes(id)
                            return (
                                <li key={id}>
                                    <span className="person-name">{nameOf(id)}</span>
                                    <span className="actions">
                                        <span className={looked ? 'looked' : 'muted'}>{looked ? 'Opened' : 'Not yet'}</span>
                                        {looked && (
                                            <button type="button" className="key" disabled={busy}
                                                aria-label={`Reset ${nameOf(id)}`}
                                                onClick={() => confirm(`Reset ${nameOf(id)}'s? Whoever opened it loses it, and it can be opened again on any device.`)
                                                    && act(() => client.resetReveal(draw.id, id))}>Reset</button>
                                        )}
                                        {canTakeOut(draw) && (
                                            <button type="button" className="key key-red" disabled={busy}
                                                aria-label={`Take ${nameOf(id)} out of the ${draw.name} draw`}
                                                onClick={() => takeOut(id)}>Take out</button>
                                        )}
                                    </span>
                                </li>
                            )
                        })}
                    </ul>
                    {removal && (
                        <>
                            <p className="hint" role="status">
                                {removal.name}'s out.{' '}
                                {draw.revealedIds.length > 0
                                    ? "Ask everyone who's already opened theirs to look again, on the same device: if theirs has changed, it'll say so."
                                    : "Nobody else has opened theirs yet, so there's nobody to tell."}
                            </p>
                            {removal.warning && <p className="warning">{removal.warning}</p>}
                        </>
                    )}
                    {nobodyLooked ? (
                        <>
                            <div className="row">
                                <button type="button" className="button" disabled={busy}
                                    onClick={() => confirm('Draw the names again?') && act(() => client.runDraw(draw.id))}>Draw again</button>
                                <button type="button" className="button" disabled={busy}
                                    onClick={() => act(() => client.undoDraw(draw.id))}>Undo draw</button>
                                <button type="button" className="button button-quiet" disabled={busy}
                                    onClick={() => confirm(`Delete the ${draw.name} draw?`) && act(() => client.deleteDraw(draw.id))}>Delete</button>
                            </div>
                            <p className="hint">Undo the draw to change who's in it{draw.giftsEach > 1 ? ', or how many each buys for' : ''}.</p>
                        </>
                    ) : (
                        <p className="hint">
                            Someone has opened theirs, so this draw can't be drawn again or deleted. If someone opened
                            the wrong one, reset it. If someone drops out, take them out: whoever was buying for them
                            gets someone else.
                        </p>
                    )}
                </>
            )}

            <DrawDetailsForm key={JSON.stringify([draw.budget, draw.giftDay, draw.message, draw.resultsVisibleFrom])} draw={draw} client={client} act={act} busy={busy} />
            <ErrorNote message={error} />
        </>
    )
    return (
        <article className="card stack draw-card">
            <Snowdrift ledge={`draw-${draw.id}`} />
            {folded ? (
                // (an earlier draw: its name and when, opened to see the rest)
                <details>
                    <summary className="draw-summary"><h3>{draw.name}</h3> {badge}</summary>
                    <div className="stack">{body}</div>
                </details>
            ) : (
                <>
                    <header className="title-row"><h3>{draw.name}</h3>{badge}</header>
                    {body}
                </>
            )}
        </article>
    )
}
