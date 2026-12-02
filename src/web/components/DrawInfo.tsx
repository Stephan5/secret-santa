import type {DrawDetails} from '../../shared/api.ts'
import {formatBudget, formatGiftDay} from '../format.ts'
import {Snowdrift} from './Snowdrift.tsx'

// What the organiser's said about a draw, for everyone in it: the budget
// and the day presents are swapped, side by side (nothing, if neither's
// set)…
export function DrawFacts({draw, giftsEach}: {draw: DrawDetails, giftsEach: number}) {
    if (!draw.budget && !draw.giftDay) return null
    return (
        <dl className="draw-facts">
            {draw.budget && (
                <div>
                    <dt>Budget</dt>
                    <dd>{formatBudget(draw.budget)}{giftsEach > 1 ? ' a present' : ''}</dd>
                </div>
            )}
            {draw.giftDay && (
                <div>
                    <dt>Presents on</dt>
                    <dd>{formatGiftDay(draw.giftDay)}</dd>
                </div>
            )}
        </dl>
    )
}

// …and their message, as they wrote it, line breaks and all, in a panel of
// its own, signed (if they've said who they are).
export function OrganiserMessage({message, from, ledge}: {message: string | null, from: string | null, ledge: string}) {
    if (!message) return null
    return (
        <section className="card card-ice organiser-message">
            <Snowdrift ledge={ledge} />
            <h2>From {from ?? 'the organiser'}</h2>
            <p>{message}</p>
        </section>
    )
}
