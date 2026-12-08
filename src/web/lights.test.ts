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
        return [{x: n[0], y: n[1]}, {x: n[6], y: n[7]}]
    }
    // (on the edge of a letter, just outside it)
    const onEdge = (p: {x: number, y: number}, g: typeof glyphs[0]) =>
        p.x >= g.left - 4 && p.x <= g.right + 4 && p.y >= g.top - 4 && p.y <= g.bottom + 4 &&
        (p.x < g.left || p.x > g.right || p.y < g.top || p.y > g.bottom)

    it('crosses the front of every other letter, edge to edge, top to bottom', () => {
        const {front} = wind(glyphs, size)
        assert.equal(front.length, 2)
        front.forEach((path, i) => {
            const g = glyphs[i * 2]
            const [from, to] = ends(path)
            assert.ok(onEdge(from, g) && onEdge(to, g), path)
            assert.ok(from.y < g.top && to.y > g.bottom, path)
        })
    })

    it('goes behind the rest, one unbroken wire', () => {
        const {front, back} = wind(glyphs, size)
        assert.equal(back.length, 3)
        const passes = [front[0], ...back, front[1]]
        for (let i = 1; i < passes.length; i++) assert.deepEqual(ends(passes[i])[0], ends(passes[i - 1])[1])
        // (up behind the middle letter, from its bottom to its top)
        const [from, to] = ends(back[1])
        assert.ok(from.y > glyphs[1].bottom && to.y < glyphs[1].top)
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
