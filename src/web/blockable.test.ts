import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {describe, it} from 'node:test'

// Ad blockers hide elements by their class and id, with lists (EasyList,
// Fanboy's social and annoyances, and those built on them, as 1Blocker's
// are) full of names like .share-message, .social-links and .ad-banner. A
// class or id with one of these words in it can vanish for anyone running
// one: the share message did. So none here has one.
const blocked = ['ad', 'ads', 'advert', 'banner', 'cookie', 'newsletter', 'popup', 'promo', 'share', 'sharing', 'social', 'sponsor', 'subscribe']

const root = import.meta.dirname

function files(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return files(path)
        return /\.(tsx|css)$/.test(entry.name) ? [path] : []
    })
}

// The class names and ids in a component or a stylesheet: in className and
// id attributes (as strings, or as string literals in an expression), and
// in selectors.
function namesIn(path: string): string[] {
    const text = readFileSync(path, 'utf8')
    if (path.endsWith('.css')) {
        const selectors = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{[^}]*\}/g, '{}')
        return [...selectors.matchAll(/[.#](-?[a-zA-Z_][\w-]*)/g)].map(m => m[1])
    }
    const attributes = [...text.matchAll(/\b(?:className|id)=(?:"([^"]*)"|\{([^}]*)\})/g)]
    return attributes.flatMap(([, plain, expression]) => {
        const strings = plain !== undefined ? [plain] : [...expression.matchAll(/'([^']*)'|`([^`$]*)/g)].map(m => m[1] ?? m[2])
        return strings.flatMap(s => s.split(/\s+/)).filter(Boolean)
    })
}

describe('class names and ids', () => {
    it("have no word in them that ad blockers' lists hide", () => {
        const found = files(root).flatMap(path => namesIn(path)
            .filter(name => name.toLowerCase().split(/[-_]/).some(word => blocked.includes(word)))
            .map(name => `${name} (${path.slice(root.length + 1)})`))
        assert.deepEqual(found, [])
    })

    it('are found (so the check above is checking something)', () => {
        const all = files(root).flatMap(namesIn)
        for (const name of ['card', 'button-primary', 'badge-organiser', 'snowdrift']) assert.ok(all.includes(name), name)
    })
})
