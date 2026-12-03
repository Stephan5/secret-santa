import type {DrawDetails} from '../../shared/api.ts'
import {planOf} from '../format.ts'
import {Snowdrift} from './Snowdrift.tsx'

// What the organiser's said about a draw, for everyone in it, in a panel of
// its own (nothing, if they've said nothing): the budget and the day
// presents are swapped, said as they'd say it, and their message, as they
// wrote it, line breaks and all; signed, if they've said who they are.
export function DrawNotes({draw, giftsEach, from, ledge}: {draw: DrawDetails, giftsEach: number, from: string | null, ledge: string}) {
    const plan = planOf(draw, giftsEach, (text, key) => <strong key={key} className="nowrap">{text}</strong>)
    if (!plan && !draw.message) return null
    return (
        <section className="card card-ice draw-notes">
            <Snowdrift ledge={ledge} />
            <h2>From {from ?? 'the organiser'}</h2>
            {plan && <p className="draw-plan">{plan}</p>}
            {draw.message && <p className="draw-message">{draw.message}</p>}
        </section>
    )
}
