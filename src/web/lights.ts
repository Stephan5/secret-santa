// A string of Christmas lights wound round the letters of a line of a
// title, as if by hand: down across the front of the letters, from just
// over their tops to just under their bottoms, and up again behind them,
// about every half an em, from just before the line to just after it;
// with a little loop where it turns round an edge, and a bulb sticking out
// of each loop under the letters, and every other one over them, away from
// the letters, at an angle (in degrees: 90 points down). Never quite the
// same twice along a line, but the same each time it's drawn. Sizes are in
// pixels, from the title's font size.

// A letter's ink: its left, right, top and bottom.
export type Glyph = {left: number, right: number, top: number, bottom: number}
type Turn = {x: number, y: number, up: boolean}
export type Strand = {front: string[], back: string[], loops: string[], bulbs: {x: number, y: number, angle: number}[]}

// (a number from 0 to 1 for each n: the same every time)
const jitter = (n: number) => {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
    return x - Math.floor(x)
}

export function wind(glyphs: Glyph[], size: number): Strand {
    const start = glyphs[0].left - 0.1 * size
    const end = glyphs.at(-1)!.right + 0.1 * size
    // (always an even number of passes, so it starts and ends over the top)
    const count = Math.max(2, 2 * Math.round((end - start) / (1.1 * size)))
    const step = (end - start) / count
    const clear = 0.05 * size

    // Where it turns: the top or bottom of the letters there (or the
    // nearest, between words), just clear of them
    const turns: Turn[] = Array.from({length: count + 1}, (_, k) => {
        const nudge = k === 0 || k === count ? 0 : (jitter(k) - 0.5) * 0.3 * step
        const x = start + k * step + nudge
        const near = glyphs.filter(g => g.left - 0.15 * size <= x && x <= g.right + 0.15 * size)
        const there = near.length ? near : [glyphs.reduce((a, b) => Math.abs((a.left + a.right) / 2 - x) <= Math.abs((b.left + b.right) / 2 - x) ? a : b)]
        const up = k % 2 === 0
        const y = up ? Math.min(...there.map(g => g.top)) - clear : Math.max(...there.map(g => g.bottom)) + clear
        return {x, y, up}
    })

    // Between turns, a pass: down the front, up the back, in turn, each a
    // gentle curve
    const front: string[] = []
    const back: string[] = []
    for (let i = 1; i < turns.length; i++) {
        const [a, b] = [turns[i - 1], turns[i]]
        const bend = (jitter(i * 5) - 0.5) * 0.25 * size
        const half = (b.y - a.y) / 2
        const path = `M${a.x} ${a.y}C${a.x + bend} ${a.y + half} ${b.x + bend} ${b.y - half} ${b.x} ${b.y}`;
        (a.up ? front : back).push(path)
    }

    // At each turn, a loop out past the edge and back, and on some, a bulb
    const loops: string[] = []
    const bulbs: Strand['bulbs'] = []
    turns.forEach(({x, y, up}, k) => {
        const out = up ? -1 : 1
        const reach = (0.12 + 0.06 * jitter(k * 3 + 1)) * size
        const spread = (0.07 + 0.04 * jitter(k * 3 + 2)) * size
        const lean = (jitter(k * 11) - 0.5) * 0.12 * size
        loops.push(`M${x} ${y}C${x + spread + lean} ${y + out * reach} ${x - spread + lean} ${y + out * reach} ${x} ${y}`)
        if (up && k % 4 !== 0) return
        const tilt = (k % 3 ? 1 : -1) * (15 + 35 * jitter(k * 13))
        bulbs.push({x: x + lean / 2, y: y + out * reach * 0.75, angle: out * 90 + tilt})
    })
    return {front, back, loops, bulbs}
}
