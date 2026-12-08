import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {wind} from './lights.ts'

describe('lights wound round the letters of a title', () => {
    const size = 60
    // (a word of six letters, then a short one, the third lowercase)
    const caps = (left: number) => ({left, right: left + 30, top: 10, bottom: 52})
    const glyphs = [0, 34, 68, 102, 136, 170].map(caps).concat({left: 230, right: 260, top: 25, bottom: 52})
    const numbers = (path: string) => path.match(/-?[\d.]+/g)!.map(Number)

    it('goes down across the front of the letters and back up behind, in turn, from before them to after', () => {
        const {front, back} = wind(glyphs, size)
        assert.equal(front.length, back.length)
        assert.ok(front.length >= 3)
        for (const path of front) {
            const [x0, y0, , , , , x1, y1] = numbers(path)
            assert.ok(y0 < 25 && y1 > 52 && x1 > x0, path)
        }
        for (const path of back) {
            const [, y0, , , , , , y1] = numbers(path)
            assert.ok(y0 > 52 && y1 < 25, path)
        }
        assert.ok(numbers(front[0])[0] < 0 && numbers(back.at(-1)!)[6] > 260)
    })

    it('turns just over the letter it turns at, lowercase or not', () => {
        const {front} = wind(glyphs, size)
        const last = numbers(front.at(-1)!)
        assert.ok(last[0] > 220 ? last[1] > 10 : last[1] < 10)
    })

    it('loops round each edge it turns at, with bulbs sticking out away from the letters', () => {
        const {front, back, loops, bulbs} = wind(glyphs, size)
        assert.equal(loops.length, front.length + back.length + 1)
        assert.ok(bulbs.length >= front.length)
        // (over the letters, pointing up; under them, down)
        for (const bulb of bulbs) assert.ok(bulb.angle < 0 ? bulb.y < 25 : bulb.y > 52, JSON.stringify(bulb))
    })

    it('is wound the same way every time', () => {
        assert.deepEqual(wind(glyphs, size), wind(glyphs, size))
    })
})
