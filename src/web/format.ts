import type {Budget, Currency} from '../shared/api.ts'

// Dates, counts and money in words, in the viewer's own locale and time zone.

export function formatWhen(iso: string): string {
    return new Intl.DateTimeFormat(undefined, {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(new Date(iso))
}

export function formatDay(iso: string): string {
    return new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(iso))
}

// <input type="datetime-local"> works in local time without a zone:
// "2026-12-25T10:00".
export function toLocalInput(iso: string | null): string {
    if (!iso) return ''
    const date = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromLocalInput(value: string): string | null {
    if (!value) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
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
// language's country (pounds, unless that says otherwise).
export function guessCurrency(): Currency {
    const region = (() => {
        try {
            return new Intl.Locale(navigator.language).maximize().region
        } catch {
            return undefined
        }
    })()
    const byRegion: Record<string, Currency> = {US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD'}
    const euro = ['IE', 'FR', 'DE', 'ES', 'IT', 'NL', 'BE', 'AT', 'PT', 'FI', 'GR', 'LU', 'SK', 'SI', 'EE', 'LV', 'LT', 'MT', 'CY', 'HR']
    if (region && euro.includes(region)) return 'EUR'
    return (region && byRegion[region]) || 'GBP'
}
