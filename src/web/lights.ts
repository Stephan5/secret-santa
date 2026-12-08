// A string of Christmas lights wound round a line of a title, as round a
// banister: across the front of the letters from the top down, round
// under them, up behind them, and round over the top again, from just
// before the line to just after it. Each pass is a curve, level where it
// turns round the top or bottom, with a bulb on it halfway, hanging off
// the front ones and poking up off the back ones (in degrees: 90 points
// down). Sizes are in pixels, from the title's font size.
export type Line = {left: number, right: number, baseline: number}
export type Pass = {path: string, front: boolean, bulb: {x: number, y: number, angle: number}}

export function coil({left, right, baseline}: Line, size: number): Pass[] {
    const top = baseline - 0.85 * size
    const bottom = baseline + 0.15 * size
    const start = left - 0.2 * size
    const end = right + 0.2 * size
    // (about 0.7em across the line for each pass, and always an even number,
    // so it ends going round the top as it starts)
    const count = Math.max(2, 2 * Math.round((end - start) / (1.4 * size)))
    const step = (end - start) / count
    return Array.from({length: count}, (_, i) => {
        const front = i % 2 === 0
        const x0 = start + i * step
        const x1 = start + (i + 1) * step
        const [y0, y1] = front ? [top, bottom] : [bottom, top]
        const half = step / 2
        const tilt = (i % 4 < 2 ? -1 : 1) * 30
        return {
            path: `M${x0} ${y0}C${x0 + half} ${y0} ${x1 - half} ${y1} ${x1} ${y1}`,
            front,
            bulb: {x: x0 + half, y: (y0 + y1) / 2, angle: (front ? 90 : -90) + tilt},
        }
    })
}
