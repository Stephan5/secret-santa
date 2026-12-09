import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {wind} from './lights.ts'

describe('lights wound round the letters of a title', () => {
    const size = 60
    // (a wide letter, a narrow one, and an ordinary lowercase one)
    const glyphs = [
        {left: 0, right: 40, top: 10, bottom: 52},
        {left: 46, right: 54, top: 10, bottom: 52},
        {left: 60, right: 90, top: 25, bottom: 52},
    ]
    const numbers = (path: string) => path.match(/-?[\d.]+/g)!.map(Number)
    const ends = (path: string) => {
        const n = numbers(path)
        return [{x: n[0], y: n[1]}, {x: n.at(-2)!, y: n.at(-1)!}]
    }
    // (on the edge of a letter, just outside it)
    const onEdge = (p: {x: number, y: number}, g: typeof glyphs[0]) =>
        p.x >= g.left - 6 && p.x <= g.right + 6 && p.y >= g.top - 6 && p.y <= g.bottom + 6 &&
        (p.x < g.left || p.x > g.right || p.y < g.top || p.y > g.bottom)

    it('crosses the front of letters from edge to opposite edge, and goes behind the rest', () => {
        const {front, back} = wind(glyphs, size)
        assert.ok(front.length > 0 && back.length > 0)
        for (const path of front) {
            const [from, to] = ends(path)
            const g = glyphs.find(g => onEdge(from, g) && onEdge(to, g))
            assert.ok(g, path)
            const upright = Math.min(from.y, to.y) < g.top && Math.max(from.y, to.y) > g.bottom
            const level = Math.min(from.x, to.x) < g.left && Math.max(from.x, to.x) > g.right
            assert.ok(upright || level, path)
        }
    })

    it('goes round letters all sorts of ways along a longer line', () => {
        const line = Array.from({length: 24}, (_, i) => ({left: i * 40, right: i * 40 + 30, top: 10, bottom: 52}))
        const {front} = wind(line, size)
        const level = front.filter(path => {
            const [from, to] = ends(path)
            return Math.abs(to.x - from.x) > Math.abs(to.y - from.y)
        })
        assert.ok(level.length > 0 && level.length < front.length, `${level.length} of ${front.length} level`)
    })

    it('is one unbroken wire', () => {
        const {front, back} = wind(glyphs, size)
        const passes = [...front, ...back].map(ends)
        // (every end but the first and last meets another)
        const meets = passes.flat().filter(p => passes.flat().filter(q => q.x === p.x && q.y === p.y).length === 2)
        assert.equal(meets.length, passes.length * 2 - 2)
    })

    it('has small bulbs close together along it, in front and behind', () => {
        const {bulbs} = wind(glyphs, size)
        const inFront = bulbs.filter(b => !b.behind)
        assert.ok(inFront.length > 0 && inFront.length < bulbs.length)
        assert.ok(bulbs.length >= 8, `${bulbs.length} bulbs`)
        for (let i = 1; i < bulbs.length; i++) {
            assert.ok(Math.hypot(bulbs[i].x - bulbs[i - 1].x, bulbs[i].y - bulbs[i - 1].y) > 0.05 * size)
        }
    })

    it('keeps the bulbs off the faces of the letters, so they can be read', () => {
        const inset = 0.06 * size
        for (const {x, y} of wind(glyphs, size).bulbs) {
            assert.ok(!glyphs.some(g => x > g.left + inset && x < g.right - inset && y > g.top + inset && y < g.bottom - inset), `${x} ${y}`)
        }
    })

    it('is wound the same way every time', () => {
        assert.deepEqual(wind(glyphs, size), wind(glyphs, size))
    })
})
