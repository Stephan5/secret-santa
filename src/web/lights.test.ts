import assert from 'node:assert/strict'
import {describe, it} from 'node:test'
import {coil} from './lights.ts'

describe('lights wound round a line of a title', () => {
    it('goes down the front and up the back in turn, from before the line to after it', () => {
        const size = 60
        const passes = coil({left: 0, right: 400, baseline: 100}, size)
        assert.equal(passes.length % 2, 0)
        passes.forEach((pass, i) => assert.equal(pass.front, i % 2 === 0))
        const points = passes.map(p => p.path.match(/-?[\d.]+/g)!.map(Number))
        // (each starts where the last ended, the first before the line and the last after it)
        for (let i = 1; i < points.length; i++) assert.deepEqual(points[i].slice(0, 2), points[i - 1].slice(6, 8))
        assert.ok(points[0][0] < 0 && points.at(-1)![6] > 400)
        // (down the front, from over the letters to under them; back up behind)
        assert.ok(points[0][1] < 100 - 0.7 * size && points[0][7] > 100)
        assert.ok(points[1][7] < points[1][1])
        // (a bulb halfway along each, hanging down off the front, up off the back)
        for (const {front, bulb} of passes) assert.ok(front ? bulb.angle > 0 : bulb.angle < 0)
    })

    it('still winds once round a single letter', () => {
        assert.equal(coil({left: 0, right: 10, baseline: 50}, 60).length, 2)
    })
})
