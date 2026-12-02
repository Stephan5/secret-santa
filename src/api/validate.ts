import {badRequest} from './http.ts'

// Checks a request body's fields, throwing a 400 that says what's wrong.
// The forms check the same things first, so these messages are mostly for
// someone calling the API directly.

export function object(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw badRequest('Expected a JSON object.')
    return value as Record<string, unknown>
}

// Trimmed, with runs of whitespace made single spaces.
export function text(value: unknown, field: string, max: number, {min = 1} = {}): string {
    if (typeof value !== 'string') throw badRequest(`${field} must be text.`)
    const cleaned = value.normalize('NFC').trim().replace(/\s+/g, ' ')
    if (cleaned.length < min) throw badRequest(min === 1 ? `${field} can't be empty.` : `${field} must be at least ${min} characters.`)
    if (cleaned.length > max) throw badRequest(`${field} can be at most ${max} characters.`)
    return cleaned
}

// Text of more than one line, or null for none: each line trimmed, with
// runs of spaces made single, and no more than one blank line in a row.
// Empty is none.
export function note(value: unknown, field: string, max: number): string | null {
    if (value === null) return null
    if (typeof value !== 'string') throw badRequest(`${field} must be text.`)
    const cleaned = value.normalize('NFC')
        .split(/\r\n?|\n/)
        .map(line => line.trim().replace(/[^\S\n]+/g, ' '))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    if (cleaned.length > max) throw badRequest(`${field} can be at most ${max} characters.`)
    return cleaned || null
}

// A calendar date, "2026-12-25", or null.
export function day(value: unknown, field: string): string | null {
    if (value === null) return null
    const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
    const [year, month, date] = match ? match.slice(1).map(Number) : []
    const real = match && new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10) === value
    if (!real) throw badRequest(`${field} must be a date, like 2026-12-25, or null.`)
    return value as string
}

// One of a list, exactly.
export function oneOf<T extends string>(value: unknown, field: string, options: readonly T[]): T {
    if (typeof value !== 'string' || !options.includes(value as T)) throw badRequest(`${field} must be one of ${options.join(', ')}.`)
    return value as T
}

// As typed: passwords aren't trimmed.
export function password(value: unknown, field: string, min: number, max: number): string {
    if (typeof value !== 'string') throw badRequest(`${field} must be text.`)
    if (value.length < min) throw badRequest(`${field} must be at least ${min} characters.`)
    if (value.length > max) throw badRequest(`${field} can be at most ${max} characters.`)
    return value
}

export function bool(value: unknown, field: string): boolean {
    if (typeof value !== 'boolean') throw badRequest(`${field} must be true or false.`)
    return value
}

export function int(value: unknown, field: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw badRequest(`${field} must be a whole number from ${min} to ${max}.`)
    }
    return value
}

export function array(value: unknown, field: string, max: number): unknown[] {
    if (!Array.isArray(value)) throw badRequest(`${field} must be a list.`)
    if (value.length > max) throw badRequest(`${field} can have at most ${max} entries.`)
    return value
}

// An ISO date-time, or null.
export function instant(value: unknown, field: string): string | null {
    if (value === null) return null
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw badRequest(`${field} must be a date and time, or null.`)
    return new Date(value).toISOString()
}

export const sameName = (a: string, b: string) => a.localeCompare(b, undefined, {sensitivity: 'accent'}) === 0
