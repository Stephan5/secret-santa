import type {Budget, Currency} from '../shared/api.ts'

// Dates, counts and money in words, in the viewer's own locale and time zone.

export function formatWhen(iso: string): string {
    return new Intl.DateTimeFormat(undefined, {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(iso))
}

// When something's shown from: just the day, "Friday 25 December", if
// it's from the start of one, as when it's the day after presents are
// swapped; otherwise the day and the time.
export function formatFrom(iso: string): string {
    const date = new Date(iso)
    if (date.getHours() !== 0 || date.getMinutes() !== 0) return formatWhen(iso)
    const pad = (n: number) => String(n).padStart(2, '0')
    return formatGiftDay(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`)
}

export function formatDay(iso: string): string {
    return new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(iso))
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

// "Mum", "Mum and Dad", "Mum, Dad and Sue"
export function listOf(items: string[]): string {
    if (items.length <= 1) return items.join('')
    return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

// "£25", "€30": no pence, as budgets are whole amounts.
export function formatBudget({amount, currency}: Budget): string {
    return new Intl.NumberFormat(undefined, {style: 'currency', currency, maximumFractionDigits: 0}).format(amount)
}

// A calendar date, "2026-12-24", as "Thursday 24 December": the day it is
// wherever you are, so not through a time zone. (With the year too, if it
// isn't this one or next.)
export function formatGiftDay(day: string): string {
    const [year, month, date] = day.split('-').map(Number)
    const thisYear = new Date().getFullYear()
    return new Intl.DateTimeFormat(undefined, {
        weekday: 'long', day: 'numeric', month: 'long',
        year: year === thisYear || year === thisYear + 1 ? undefined : 'numeric',
    }).format(new Date(year, month - 1, date))
}

// The currency a new draw's budget starts in, going by the browser's
// language's country (pounds, unless that says otherwise). A language
// without one is taken to be its usual country's ("fr", France), but not
// English, whose would be the US.
export function guessCurrency(): Currency {
    const region = (() => {
        try {
            const locale = new Intl.Locale(navigator.language)
            return locale.region ?? (locale.language === 'en' ? undefined : locale.maximize().region)
        } catch {
            return undefined
        }
    })()
    const byRegion: Record<string, Currency> = {US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD'}
    const euro = ['IE', 'FR', 'DE', 'ES', 'IT', 'NL', 'BE', 'AT', 'PT', 'FI', 'GR', 'LU', 'SK', 'SI', 'EE', 'LV', 'LT', 'MT', 'CY', 'HR']
    if (region && euro.includes(region)) return 'EUR'
    return (region && byRegion[region]) || 'GBP'
}
