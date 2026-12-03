import type {DrawDetails} from '../../shared/api.ts'
import {formatBudget, formatGiftDay} from '../format.ts'
import {Snowdrift} from './Snowdrift.tsx'

// What the organiser's said about a draw, for everyone in it, in a panel of
// its own (nothing, if they've said nothing): the budget and the day
// presents are swapped, said as they'd say it, and their message, as they
// wrote it, line breaks and all; signed, if they've said who they are.
export function DrawNotes({draw, giftsEach, from, ledge}: {draw: DrawDetails, giftsEach: number, from: string | null, ledge: string}) {
    const plan = planOf(draw, giftsEach)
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

// "Spend around £25 on the gift, and bring it on Thursday 24 December.",
// or as much of that as there is (with more than one each, "on each gift"
// and "bring them")
function planOf({budget, giftDay}: DrawDetails, giftsEach: number) {
    const several = giftsEach > 1
    const spend = budget && <>Spend around <strong>{formatBudget(budget)}</strong> on {several ? 'each gift' : 'the gift'}</>
    const day = giftDay && <strong className="nowrap">{formatGiftDay(giftDay)}</strong>
    if (spend && day) return <>{spend}, and bring {several ? 'them' : 'it'} on {day}.</>
    if (spend) return <>{spend}.</>
    if (day) return <>Bring {several ? 'your gifts' : 'your gift'} on {day}.</>
    return null
}
