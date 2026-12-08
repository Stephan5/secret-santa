// A string of Christmas lights wound round the letters of a line of a
// title, as if by hand. It goes round each letter's ink from edge to edge,
// across the front of it once, down from its left side to its right or up
// from its bottom to its top, the one way and the other in turn, and on
// behind to the next; or, round a wide letter, twice: down across to its
// bottom, up behind to its top, and across again to its right side. Where
// it turns at an edge it runs along it, just outside, as wire wrapped round
// something does. Small bulbs hang off it all along, close together,
// sticking out from the letter at all sorts of angles: in front, with a
// little loop where each is clipped on, or behind, peeking out round the
// edges; never over the face of a letter, so it can be read (in degrees: 90
// points down). Never
// quite the same twice along a line, but the same each time it's drawn.
// Sizes are in pixels, from the title's font size.

// A letter's ink: its left, right, top and bottom.
export type Glyph = {left: number, right: number, top: number, bottom: number}
export type Bulb = {x: number, y: number, angle: number, behind: boolean}
export type Strand = {front: string[], back: string[], loops: string[], bulbs: Bulb[]}
type Point = {x: number, y: number}
// (a point just outside an edge: where it is, which way is out, and which
// way along the edge the wire's going)
type Turn = Point & {out: Point, along: Point}

// (a number from 0 to 1 for each n: the same every time)
const jitter = (n: number) => {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
    return x - Math.floor(x)
}

// A point on a cubic curve, and the way it's going there
function on([a, b, c, d]: Point[], t: number): {at: Point, way: Point} {
    const u = 1 - t
    const at = {
        x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
        y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
    }
    const way = {
        x: 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x),
        y: 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y),
    }
    return {at, way}
}

const degrees = (p: Point) => Math.atan2(p.y, p.x) * 180 / Math.PI

export function wind(glyphs: Glyph[], size: number): Strand {
    const clear = 0.03 * size

    // Round each letter: where it turns, as a distance round its edges
    // clockwise from its top left (0 to 1 the top, 1 to 2 the right side, 2
    // to 3 the bottom, 3 to 4 the left side)
    const turns: Turn[] = []
    const fronts = new Set<number>()
    glyphs.forEach((g, i) => {
        const width = g.right - g.left
        const height = g.bottom - g.top
        const wide = width > 0.55 * size
        const round = wide ? [3.7, 2.3, 0.45, 1.75] : i % 2 ? [2.75, 0.75] : [3.7, 1.75]
        round.forEach((r, j) => {
            if (j % 2 === 0) fronts.add(turns.length)
            const t = r + (jitter(i * 7 + j) - 0.5) * 0.24
            const side = Math.floor(t) % 4
            const f = t - Math.floor(t)
            const sides: Turn[] = [
                {x: g.left + f * width, y: g.top - clear, out: {x: 0, y: -1}, along: {x: 1, y: 0}},
                {x: g.right + clear, y: g.top + f * height, out: {x: 1, y: 0}, along: {x: 0, y: 1}},
                {x: g.right - f * width, y: g.bottom + clear, out: {x: 0, y: 1}, along: {x: -1, y: 0}},
                {x: g.left - clear, y: g.bottom - f * height, out: {x: -1, y: 0}, along: {x: 0, y: -1}},
            ]
            turns.push(sides[side])
        })
    })

    // Along each edge, the wire goes the way it's heading: to the next turn
    turns.forEach((turn, k) => {
        const next = turns[k + 1] ?? turn
        const prev = turns[k - 1] ?? turn
        const heading = (next.x - prev.x) * turn.along.x + (next.y - prev.y) * turn.along.y
        if (heading < 0) turn.along = {x: -turn.along.x, y: -turn.along.y}
    })

    const front: string[] = []
    const back: string[] = []
    const loops: string[] = []
    const bulbs: Bulb[] = []
    // (a bulb every so far along the wire, to one side of it and then the
    // other, on the front or round the back)
    const spacing = 0.15 * size
    // (bulbs keep off the face of the letters, the wire's middle there bare,
    // so it can still be read: they hang off the edges, out and away)
    const inset = 0.06 * size
    const over = (p: Point) => glyphs.some(g => p.x > g.left + inset && p.x < g.right - inset && p.y > g.top + inset && p.y < g.bottom - inset)
    const away = (p: Point) => {
        const g = glyphs.reduce((a, b) => Math.abs((b.left + b.right) / 2 - p.x) < Math.abs((a.left + a.right) / 2 - p.x) ? b : a)
        return {x: p.x - (g.left + g.right) / 2, y: (p.y - (g.top + g.bottom) / 2) * 2}
    }
    let travelled = spacing / 2
    let next = spacing / 2
    for (let k = 1; k < turns.length; k++) {
        const [a, b] = [turns[k - 1], turns[k]]
        // (kept short, so it hugs the edges it turns round rather than bowing out)
        const reach = Math.min(0.35 * Math.hypot(b.x - a.x, b.y - a.y), 0.18 * size)
        const curve = [a, {x: a.x + a.along.x * reach, y: a.y + a.along.y * reach}, {x: b.x - b.along.x * reach, y: b.y - b.along.y * reach}, b]
        const path = `M${a.x} ${a.y}C${curve[1].x} ${curve[1].y} ${curve[2].x} ${curve[2].y} ${b.x} ${b.y}`
        const behind = !fronts.has(k - 1)
        ;(behind ? back : front).push(path)
        let last: Point = a
        for (let step = 1; step <= 24; step++) {
            const {at, way} = on(curve, step / 24)
            travelled += Math.hypot(at.x - last.x, at.y - last.y)
            last = at
            if (travelled < next) continue
            next += spacing * (0.85 + 0.3 * jitter(bulbs.length * 3))
            if (over(at)) continue
            const out = away(at)
            const side = way.y * out.x - way.x * out.y > 0 ? 1 : -1
            const angle = degrees(way) + side * (45 + 90 * jitter(bulbs.length * 5))
            bulbs.push({x: at.x, y: at.y, angle, behind})
            if (behind) continue
            // (clipped on with a little loop on the other side)
            const r = 0.035 * size
            const rad = (angle + 180) * Math.PI / 180
            const cx = at.x + Math.cos(rad) * r
            const cy = at.y + Math.sin(rad) * r
            loops.push(`M${at.x} ${at.y}C${cx + (cy - at.y) * 1.6} ${cy - (cx - at.x) * 1.6} ${cx - (cy - at.y) * 1.6} ${cy + (cx - at.x) * 1.6} ${at.x} ${at.y}`)
        }
    }
    return {front, back, loops, bulbs}
}
