// A string of Christmas lights wound round the letters of a line of a
// title, as if by hand. It goes round each letter's ink from edge to edge,
// any which way: upright, level or slanting across it, round behind and on
// to the next; across the front of some, bending round their depth, behind the
// rest, twice round a few.
// Where it turns at an edge it runs along it, just outside, as wire wrapped
// round something does. Small bulbs hang off it all along, close together,
// sticking out from the letter at all sorts of angles: in front, or behind,
// peeking out round the edges; never over the face of a letter, so it can
// be read (in degrees: 90 points down). Never the same twice along a line,
// but the same each time it's drawn.
// Sizes are in pixels, from the title's font size.

// A letter's ink: its left, right, top and bottom.
export type Glyph = {left: number, right: number, top: number, bottom: number}
export type Bulb = {x: number, y: number, angle: number, behind: boolean}
export type Strand = {front: string[], back: string[], bulbs: Bulb[]}
type Point = {x: number, y: number}
// (a point just outside an edge: where it is, which way is out, which
// way along the edge the wire's going; and, round the bottom and the right,
// where the letter's depth shows as its shadow, where it comes off the face)
type Turn = Point & {out: Point, along: Point, face: Point}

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

// (the ways it goes across a letter, from one edge to the other: upright,
// down or up; level, near its top or its bottom; slanting, down or up;
// never through its middle, where it would strike it through. And twice
// round a wide one: level across near its top, back behind, and level
// across near its bottom.)
const ways = [[0.35, 2.6], [2.4, 0.65], [3.72, 1.28], [3.25, 1.75], [3.65, 1.8], [3.2, 1.35]]
const twice = [3.72, 1.28, 3.25, 1.75]

export function wind(glyphs: Glyph[], size: number): Strand {
    const clear = 0.03 * size
    // (how deep the letters are: their shadow, down and to the right)
    const depth = 0.06 * size

    // Round each letter: where it turns, as a distance round its edges
    // clockwise from its top left (0 to 1 the top, 1 to 2 the right side, 2
    // to 3 the bottom, 3 to 4 the left side)
    const turns: Turn[] = []
    const fronts = new Set<number>()
    glyphs.forEach((g, i) => {
        const width = g.right - g.left
        const height = g.bottom - g.top
        const pick = jitter(i * 31)
        const round = width > 0.55 * size && pick < 0.3 ? twice : ways[Math.floor(jitter(i * 43) * ways.length)]
        const inFront = pick < 0.35
        round.forEach((r, j) => {
            if (inFront && j % 2 === 0) fronts.add(turns.length)
            const t = r + (jitter(i * 7 + j) - 0.5) * 0.3
            const side = Math.floor(t) % 4
            const f = t - Math.floor(t)
            const top = {x: g.left + f * width, y: g.top - clear}
            const right = {x: g.right, y: g.top + f * height}
            const bottom = {x: g.right - f * width, y: g.bottom}
            const left = {x: g.left - clear, y: g.bottom - f * height}
            const sides: Turn[] = [
                {...top, face: top, out: {x: 0, y: -1}, along: {x: 1, y: 0}},
                {x: right.x + depth + clear, y: right.y + depth, face: right, out: {x: 1, y: 0}, along: {x: 0, y: 1}},
                {x: bottom.x + depth, y: bottom.y + depth + clear, face: bottom, out: {x: 0, y: 1}, along: {x: -1, y: 0}},
                {...left, face: left, out: {x: -1, y: 0}, along: {x: 0, y: -1}},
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
        const [from, to] = [turns[k - 1], turns[k]]
        const behind = !fronts.has(k - 1)
        // (across the front, it goes from face edge to face edge, bending round
        // the letter's depth onto its face and off it again)
        const [a, b] = behind ? [from, to] : [from.face, to.face]
        // (pulled tight: nearly straight across, only just turning round the edges)
        const reach = Math.min(0.25 * Math.hypot(b.x - a.x, b.y - a.y), 0.1 * size)
        const curve = [a, {x: a.x + from.along.x * reach, y: a.y + from.along.y * reach}, {x: b.x - to.along.x * reach, y: b.y - to.along.y * reach}, b]
        const path = `M${from.x} ${from.y}L${a.x} ${a.y}C${curve[1].x} ${curve[1].y} ${curve[2].x} ${curve[2].y} ${b.x} ${b.y}L${to.x} ${to.y}`
        ;(behind ? back : front).push(path)
        let last: Point = a
        for (let step = 1; step <= 24; step++) {
            const {at, way} = on(curve, step / 24)
            travelled += Math.hypot(at.x - last.x, at.y - last.y)
            last = at
            if (travelled < next) continue
            next += spacing * (0.85 + 0.3 * jitter(bulbs.length * 3))
            const previous = bulbs.at(-1)
            if (over(at) || (previous && Math.hypot(at.x - previous.x, at.y - previous.y) < 0.1 * size)) continue
            const out = away(at)
            const side = way.y * out.x - way.x * out.y > 0 ? 1 : -1
            const angle = degrees(way) + side * (45 + 90 * jitter(bulbs.length * 5))
            bulbs.push({x: at.x, y: at.y, angle, behind})
        }
    }
    return {front, back, bulbs}
}
