// Snow: flakes falling down the window, behind everything (on `fall`, a
// canvas fixed over the viewport), and settling where they land on a
// ledge: any `canvas.snowdrift` in the page, sat on top of something (the
// footer's divider; on home, the steps' numbers and the start button). How
// much each holds is kept here by its `data-ledge` name, not in the page,
// so it carries on building from page to page. `data-depth` is how deep, in
// CSS pixels, it can get; `data-hang`, how far it can hang over the front
// edge, as snow on a ledge does. The snow lies along the top of what the ledge is
// on, round its corners as they curve away (so the canvas is sized and
// placed here, reaching down over them), thinning out to nothing where it
// would slide off, and rounding off at the ends (`data-taper`, how far in). With reduced motion asked for: a still scatter of
// flakes, and the snow already settled.

// Levers for fiddling: each a multiplier on how it is now, so 1 leaves it
// as it is, 2 doubles it, 0.5 halves it.
const tune = {
    // Falling
    // (how many flakes there are)
    flakes: 1,
    // (how big each flake is; bigger ones also fall faster and bring more snow)
    flakeSize: 1,
    // (how fast they fall)
    fallSpeed: 1,
    // (how far each one drifts from side to side as it falls)
    sway: 3,
    // (how hard the wind pushes them all, back and forth, over time)
    wind: 5,

    // Settling
    // (how much snow each flake leaves on a ledge: how fast it builds up)
    settling: 1.25,
    // (how wide each flake's snow spreads where it lands)
    spread: 0.75,
    // (how fast the snow evens out as it lies; lower leaves it lumpier for longer)
    smoothing: 0.75,
    // (how much more of it lands where the drifts are deepest: 0, an even
    // blanket that only takes their shape as it fills up; 2, every bit of it
    // in proportion, as if it were swelling up into them)
    drifting: 1,
    // (how much snow there is on a ledge when it's first seen, of its fill)
    dusting: 1,

    // The shape it settles into
    // (how deep it can get, on every ledge; past about 1, mind the room the
    // page leaves for it above the footer, in Page.css)
    depth: 1,
    // (how high the drifts rise, and low they dip, along a ledge)
    heaps: 1.5,
    // (how long each drift is, end to end)
    driftLength: 1,
    // (how far in from the ends it rounds off over)
    endRounding: 1,
    // (how far it hangs down over the front edge)
    hang: 1,
    // (how much it glows)
    glow: 0.75,
}

type Flake = {x: number, y: number, r: number, vy: number, swayAmp: number, swayFreq: number, phase: number, alpha: number}

type Ledge = {
    canvas: HTMLCanvasElement
    context: CanvasRenderingContext2D
    // (what it's on)
    on: HTMLElement
    name: string
    width: number
    height: number
    // (the top of what it's on, down from the canvas's top, at each column)
    base: number[]
    hang: number
    caps: number[]
    // (how far in from the ends, in CSS pixels, its snow rounds off over
    // when it's as deep as it gets)
    taper: number
    // (the radius of its top corners, in CSS pixels)
    corner: number
    // (how much of what lands on each column stays, of the average)
    catches: number[]
    changed: boolean
}

// Every flake that reaches a ledge settles on it, so there's none falling
// straight down below one but what drifts in from the side.
// (a ledge's snow is a row of columns this wide, in CSS pixels, each with
// its own depth)
const column = 3
// (how steep a corner snow still clings to, round the ends of a ledge: a
// slope of 1.5, a little past 45 degrees)
const cling = 1.5
const piles = new Map<string, number[]>()

// The snow gathered on one ledge, moved to another (as when what it was on
// becomes something else), leaving the first bare.
export function moveSnow(from: string, to: string) {
    const pile = piles.get(from)
    if (!pile) return
    piles.set(to, pile.slice())
    piles.set(from, pile.map(() => 0))
}

export function startSnow(fall: HTMLCanvasElement, root: HTMLElement): () => void {
    const fallContext = fall.getContext('2d')
    if (!fallContext) return () => {}
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const sprite = flakeSprite()

    let width = 0
    let height = 0
    let ratio = 1
    const flakes: Flake[] = []
    let ledges: Ledge[] = []
    const observer = new ResizeObserver(() => { for (const ledge of ledges) size(ledge); if (reduced) draw() })

    function newFlake(anywhere: boolean): Flake {
        // mostly small, far-off flakes; a few big, near ones, falling faster
        const r = (0.7 + Math.random() ** 2.2 * 2.8) * tune.flakeSize
        return {
            x: Math.random() * width,
            y: anywhere ? Math.random() * height : -8 - Math.random() * 40,
            r,
            vy: (16 + r * 15) * tune.fallSpeed,
            swayAmp: (6 + Math.random() * 14) * tune.sway,
            swayFreq: 0.4 + Math.random() * 0.8,
            phase: Math.random() * Math.PI * 2,
            alpha: Math.min(1, 0.35 + (r / 3.5) * 0.6),
        }
    }

    function resize() {
        ratio = Math.min(devicePixelRatio || 1, 2)
        width = innerWidth
        height = innerHeight
        fall.width = Math.round(width * ratio)
        fall.height = Math.round(height * ratio)
        fallContext!.setTransform(ratio, 0, 0, ratio, 0, 0)
        for (const ledge of ledges) size(ledge)

        const wanted = Math.round(Math.min(400, (width * height) / 2000) * tune.flakes)
        while (flakes.length < wanted) flakes.push(newFlake(true))
        flakes.length = wanted
    }

    // (the ledges in the page now, keeping any already known; the page's
    // content can change under it)
    function findLedges() {
        const found = [...root.querySelectorAll<HTMLCanvasElement>('canvas.snowdrift')]
        const kept = ledges.filter(ledge => found.includes(ledge.canvas))
        for (const ledge of ledges) if (!kept.includes(ledge)) { observer.unobserve(ledge.canvas); observer.unobserve(ledge.on) }
        for (const canvas of found) {
            if (kept.some(ledge => ledge.canvas === canvas)) continue
            const context = canvas.getContext('2d')
            if (!context) continue
            const ledge: Ledge = {canvas, context, on: onOf(canvas), name: canvas.dataset.ledge ?? 'ledge', width: 0, height: 0, base: [], hang: 0, caps: [], taper: 0, corner: 0, catches: [], changed: true}
            size(ledge)
            // (and resized with what it's on, too, not only with the page: a
            // button measured before its font has loaded is wider than it
            // turns out, and its snow would carry on round a corner that
            // isn't there)
            observer.observe(canvas)
            observer.observe(ledge.on)
            kept.push(ledge)
        }
        ledges = kept
    }

    // A ledge's size and shape, and so how much snow it can hold where
    function size(ledge: Ledge) {
        const {canvas} = ledge
        const on = onOf(canvas)
        if (on !== ledge.on) { observer.unobserve(ledge.on); observer.observe(on); ledge.on = on }
        // (sizes before any turn it's given: offsetWidth and so on)
        const width = on.offsetWidth
        const style = getComputedStyle(on)
        const corner = Math.min(parseFloat(style.borderTopLeftRadius) || 0, on.offsetHeight / 2, width / 2)
        const depth = Number(canvas.dataset.depth ?? 12) * tune.depth
        ledge.hang = Number(canvas.dataset.hang ?? 0) * tune.hang
        // (reaching down over the corners, and as far as the snow hangs)
        const reach = Math.max(corner, ledge.hang)
        // (left and bottom place it from inside any border, but it's
        // lying on the outside of that, the whole width, corners and all;
        // so out over the border, or it's shifted in at one end and past
        // the other)
        const borderLeft = parseFloat(style.borderLeftWidth) || 0
        const borderTop = parseFloat(style.borderTopWidth) || 0
        canvas.style.left = `${-borderLeft}px`
        canvas.style.width = `${width}px`
        canvas.style.height = `${depth + reach}px`
        canvas.style.bottom = `calc(100% + ${borderTop - reach}px)`
        ledge.width = width
        ledge.height = depth + reach
        canvas.width = Math.round(ledge.width * ratio)
        canvas.height = Math.round(ledge.height * ratio)
        ledge.context.setTransform(ratio, 0, 0, ratio, 0, 0)

        const columns = Math.max(2, Math.ceil(ledge.width / column) + 1)
        ledge.base = []
        for (let i = 0; i < columns; i++) {
            const x = Math.min(i * column, width)
            const fromEnd = Math.min(x, width - x)
            const drop = fromEnd < corner ? corner - Math.sqrt(corner ** 2 - (corner - fromEnd) ** 2) : 0
            ledge.base[i] = depth + drop
        }
        // (and none holds where what it's on is steeper than 45 degrees,
        // less the steeper it gets on the way)
        ledge.taper = Number(canvas.dataset.taper ?? 0) * tune.endRounding
        ledge.corner = corner
        ledge.caps = capsFor(columns, depth).map((cap, i) => {
            const slope = Math.abs(ledge.base[Math.min(columns - 1, i + 1)] - ledge.base[Math.max(0, i - 1)]) / (2 * column)
            return cap * Math.max(0, 1 - slope) ** 2
        })
        const mean = ledge.caps.reduce((sum, cap) => sum + cap, 0) / columns || 1
        ledge.catches = ledge.caps.map(cap => Math.max(0, 1 + 0.5 * tune.drifting * (cap / mean - 1)))
        let pile = piles.get(ledge.name)
        // (resampled from what had gathered at the old width, or, the first
        // time, an even dusting to start from)
        if (!pile || pile.length !== columns) pile = pile ? resample(pile, columns) : ledge.caps.map(cap => Math.min(cap, mean * 0.15 * tune.dusting))
        if (reduced) pile = ledge.caps.slice()
        for (let i = 0; i < columns; i++) pile[i] = Math.min(pile[i], ledge.caps[i])
        piles.set(ledge.name, pile)
        ledge.changed = true
    }

    // A flake landed in column i of a ledge: its snow, spread softly either
    // side, more of it where the wind piles it up (where the drifts will be
    // deepest), less where it blows off (the ends, the lows). It can heap up
    // past what the ledge holds there for a moment, till settle lets it slide.
    function deposit(ledge: Ledge, i: number, r: number) {
        const p = piles.get(ledge.name)!
        const amount = r * r * 0.75 * tune.settling * ledge.catches[i]
        // (a bell curve, about 15px either side holding most of it, by default)
        const width = 50 * tune.spread ** 2
        const reach = Math.ceil(12 * tune.spread)
        const whole = Math.sqrt(width * Math.PI)
        for (let d = -reach; d <= reach; d++) {
            const j = i + d
            if (j < 0 || j >= p.length) continue
            p[j] += amount * Math.exp(-(d * d) / width) / whole
        }
        ledge.changed = true
    }

    // The snow on a ledge settling as it lies: a little of it shuffling
    // along to where it's shallower, so the bumps flakes leave soften into
    // the rest, and wherever there's more than the ledge holds, the extra
    // sliding off to either side, filling in the hollows beside it. So it builds up as an even blanket, then drifts,
    // and only at the last fills out to the full shape of its caps.
    function settle(ledge: Ledge, dt: number) {
        const p = piles.get(ledge.name)!
        const {caps, base} = ledge
        const n = p.length
        const before = p.slice()
        // (as many passes as it takes to shuffle that much without overshooting)
        const total = 15 * dt * tune.smoothing
        const passes = Math.max(1, Math.ceil(total / 0.45))
        const k = total / passes
        for (let pass = 0; pass < passes; pass++) {
            const q = p.slice()
            for (let j = 0; j < n - 1; j++) {
                // (from the deeper of each two side by side to the other, but
                // only as much as there's room for)
                const flow = k * (q[j] - q[j + 1])
                const room = flow > 0 ? caps[j + 1] - q[j + 1] : caps[j] - q[j]
                const moved = Math.sign(flow) * Math.min(Math.abs(flow), Math.max(0, room))
                p[j] -= moved
                p[j + 1] += moved
            }
        }
        // (where it's steeper than snow lies, some sliding down, to where
        // there's room for it: a slope of 1 in 7 or so)
        const steepest = column * 0.15
        for (let j = 0; j < n - 1; j++) {
            const drop = (p[j] - base[j]) - (p[j + 1] - base[j + 1])
            if (Math.abs(drop) <= steepest) continue
            const want = (Math.abs(drop) - steepest) / 2
            const room = drop > 0 ? caps[j + 1] - p[j + 1] : caps[j] - p[j]
            const moved = Math.sign(drop) * Math.min(want, Math.max(0, room))
            p[j] -= moved
            p[j + 1] += moved
        }
        for (let pass = 0; pass < 4; pass++) {
            for (let j = 0; j < n; j++) {
                const extra = p[j] - caps[j]
                if (extra <= 0) continue
                p[j] = caps[j]
                // (to either side, or, at the ends, all back in along it)
                if (j === 0) p[1] += extra
                else if (j === n - 1) p[n - 2] += extra
                else { p[j - 1] += extra / 2; p[j + 1] += extra / 2 }
            }
        }
        // (and what's still over after that, gone: blown off)
        let moved = 0
        for (let j = 0; j < n; j++) {
            p[j] = Math.max(0, Math.min(caps[j], p[j]))
            moved = Math.max(moved, Math.abs(p[j] - before[j]))
        }
        if (moved > 0.005) ledge.changed = true
    }

    function drawLedge(ledge: Ledge) {
        const p = piles.get(ledge.name)!
        const {base, hang, caps, taper, corner} = ledge
        const n = p.length
        const c = ledge.context
        const {width: w, height: h} = ledge
        const x = (i: number) => Math.min(i * column, w)
        const top = (i: number) => base[i] - p[i]
        // (its underside: what it's lying on, less an even lip where it hangs
        // a little over the front, growing as the snow above it does, so it
        // only hangs its furthest once that's as deep as it gets: it builds
        // up, not down)
        const half = Math.floor((n - 1) / 2)
        // (where any corners end, and it's level)
        const level = Math.min(...base)
        let flatLo = 0
        while (flatLo < half && base[flatLo] > level + 0.01) flatLo++
        let flatHi = n - 1
        while (flatHi > n - 1 - half && base[flatHi] > level + 0.01) flatHi--
        // (how full it is, for how far the lip hangs: round a corner, as
        // full as where the corner starts, since what each bit of a corner
        // holds is so little that the first few flakes fill it, and the lip
        // would jump down there, ahead of the rest)
        const fill = (i: number) => {
            const j = Math.max(flatLo, Math.min(flatHi, i))
            return caps[j] > 0 ? Math.min(1, p[j] / caps[j]) : 0
        }
        const under = (i: number) => base[i] + hang * fill(i)
        // (what it's lying on, anywhere along it, worked out from its corners
        // rather than read off the columns, which are too coarse for a small
        // one: how far that's dropped away there, and how steep it is)
        const fromEnd = (at: number) => Math.min(at, w - at)
        const drop = (at: number) => {
            const f = fromEnd(at)
            return f < corner ? corner - Math.sqrt(corner ** 2 - (corner - f) ** 2) : 0
        }
        const slope = (at: number) => {
            const f = fromEnd(at)
            return f < corner ? (corner - f) / Math.sqrt(Math.max(1e-6, corner ** 2 - (corner - f) ** 2)) : 0
        }
        const along = (f: (i: number) => number, at: number) => {
            const i = Math.max(0, Math.min(n - 1, at / column))
            const j = Math.min(n - 2, Math.floor(i))
            return f(j) + (f(j + 1) - f(j)) * (i - j)
        }
        const underAt = (at: number) => level + drop(at) + hang * along(fill, at)
        // (how much deeper, straight down, snow is on a slope than across it)
        const lift = (at: number) => Math.min(2, Math.hypot(1, slope(at)))
        // Where each end comes to: round any corner, down it as far as it's
        // no steeper than snow will cling to, so it wraps over the corner
        // rather than jutting out level past it into thin air (on a square
        // ledge, the very end); and the columns just inside that.
        const loX = corner * (1 - Math.sin(Math.atan(cling)))
        const hiX = w - loX
        const lo = Math.min(half, Math.ceil(loX / column))
        const hi = Math.max(n - 1 - half, Math.min(n - 1, Math.floor(hiX / column)))
        // Each end rounds off, as a pillow of snow does, from its top, down
        // onto where it comes to: over a length in keeping with how deep it
        // is near there, a short curl to a thin dusting, the ledge's whole
        // taper once it's as deep as it gets; and over all of any corner,
        // draped round it (as deep as where it starts, across the slope,
        // thinning only as it rounds off), since how much each bit of a
        // corner would hold on its own falls away to nothing as it steepens,
        // and that left a long curve, like a round button's, trailing a thin
        // tail of it. (Given as how many columns in from where it comes to it
        // starts.)
        function capAt(end: number, inward: number): number {
            const near = end + inward * Math.min(half, Math.round(taper / column))
            const full = caps[near] > 0 ? Math.min(1, p[near] / caps[near]) : 0
            const length = Math.max((under(near) - top(near)) * 0.6, taper * full)
            return Math.round(length / column)
        }
        const left = Math.min(half, Math.max(flatLo, lo + capAt(lo, 1)))
        const right = Math.max(n - 1 - half, Math.min(flatHi, hi - capAt(hi, -1)))
        // (draped from the top at column `from`, round to where it comes to,
        // `to` along, as a quarter of an ellipse; or back, the other way)
        function drape(from: number, to: number, back: boolean) {
            const deep = Math.max(0, under(from) - top(from)) / lift(x(from))
            const steps = 24
            for (let s = 1; s <= steps; s++) {
                const angle = (back ? steps - s : s) / steps * Math.PI / 2
                const at = x(from) + (to - x(from)) * Math.sin(angle)
                c.lineTo(at, underAt(at) - deep * lift(at) * Math.cos(angle))
            }
        }

        c.clearRect(0, 0, w, h)
        c.beginPath()
        // along the top of the snow...
        c.moveTo(x(left), top(left))
        for (let i = left + 1; i <= right; i++) {
            const midX = (x(i - 1) + x(i)) / 2
            const midY = (top(i - 1) + top(i)) / 2
            c.quadraticCurveTo(x(i - 1), top(i - 1), midX, midY)
        }
        c.lineTo(x(right), top(right))
        // ...down round its far end...
        drape(right, hiX, false)
        c.lineTo(x(hi), under(hi))
        // ...back along its underside, round any corners...
        for (let i = hi - 1; i >= lo; i--) {
            const midX = (x(i + 1) + x(i)) / 2
            c.quadraticCurveTo(x(i + 1), under(i + 1), midX, (under(i + 1) + under(i)) / 2)
        }
        c.lineTo(x(lo), under(lo))
        c.lineTo(loX, underAt(loX))
        // ...and up round its near end
        drape(left, loX, true)
        c.closePath()
        const shade = c.createLinearGradient(0, 0, 0, h)
        shade.addColorStop(0, '#ffffff')
        shade.addColorStop(1, '#c9d4ea')
        c.fillStyle = shade
        c.shadowColor = 'rgb(200 220 255 / 0.45)'
        // (a glow, less on a small ledge, so it doesn't spill off the ends)
        c.shadowBlur = Math.min(6, 1 + Math.max(...p) / 2) * tune.glow
        c.fill()
        c.shadowBlur = 0
        ledge.changed = false
    }

    function drawFlakes() {
        const c = fallContext!
        c.clearRect(0, 0, width, height)
        for (const flake of flakes) {
            const size = flake.r * 4
            c.globalAlpha = flake.alpha
            c.drawImage(sprite, flake.x - size / 2, flake.y - size / 2, size, size)
        }
        c.globalAlpha = 1
    }

    function draw() {
        drawFlakes()
        for (const ledge of ledges) if (ledge.changed) drawLedge(ledge)
    }

    let last = performance.now()
    let frame = 0
    let frames = 0
    function tick(now: number) {
        const dt = Math.min(0.05, (now - last) / 1000)
        last = now
        const t = now / 1000
        const wind = (Math.sin(t * 0.07) * 10 + Math.sin(t * 0.23) * 4) * tune.wind
        if (++frames % 60 === 0) findLedges()
        const boxes = ledges.map(ledge => ledge.canvas.getBoundingClientRect())
        for (const ledge of ledges) settle(ledge, dt)

        flakes: for (let n = 0; n < flakes.length; n++) {
            const flake = flakes[n]
            flake.y += flake.vy * dt
            flake.x += (wind + Math.sin(t * flake.swayFreq + flake.phase) * flake.swayAmp) * dt
            if (flake.x < -10) flake.x += width + 20
            if (flake.x > width + 10) flake.x -= width + 20

            // landing on a ledge, where it's in view
            for (let k = 0; k < ledges.length; k++) {
                const box = boxes[k]
                if (flake.x < box.left || flake.x >= box.right) continue
                const ledge = ledges[k]
                const p = piles.get(ledge.name)!
                const i = Math.min(p.length - 1, Math.floor(((flake.x - box.left) / box.width) * ledge.width / column))
                const scale = box.height / ledge.height
                const under = box.top + ledge.base[i] * scale
                if (flake.y >= under - p[i] * scale && flake.y <= under + 6) {
                    deposit(ledge, i, flake.r)
                    flakes[n] = newFlake(false)
                    continue flakes
                }
            }
            if (flake.y > height + 10) flakes[n] = newFlake(false)
        }

        draw()
        frame = requestAnimationFrame(tick)
    }

    function onResize() {
        resize()
        if (reduced) draw()
    }

    findLedges()
    resize()
    if (reduced) draw()
    else frame = requestAnimationFrame(tick)
    addEventListener('resize', onResize)
    // (a ledge put in the page found straight away, its snow on it from the
    // first time it's seen, not popping in a moment later)
    const added = new MutationObserver(records => {
        if (!records.some(record => record.addedNodes.length || record.removedNodes.length)) return
        findLedges()
        if (reduced) draw()
    })
    added.observe(root, {childList: true, subtree: true})

    return () => {
        cancelAnimationFrame(frame)
        removeEventListener('resize', onResize)
        observer.disconnect()
        added.disconnect()
    }
}

// How deep the snow can get along a ledge: most of its height, rising and
// falling gently in long, low drifts. (Its ends round off as it's drawn:
// drawLedge.)
function capsFor(columns: number, height: number): number[] {
    const caps: number[] = []
    for (let i = 0; i < columns; i++) {
        const x = i * column
        const along = x / tune.driftLength
        const drifts = Math.max(0, 0.78 + (0.16 * Math.sin(along / 60 + 1.3) + 0.06 * Math.sin(along / 31 + 0.4)) * tune.heaps)
        caps[i] = Math.min(height, height * 0.9 * drifts)
    }
    return caps
}

// What a ledge's canvas is placed against: the nearest positioned thing
// it's in.
function onOf(canvas: HTMLCanvasElement): HTMLElement {
    return (canvas.offsetParent as HTMLElement | null) ?? canvas.parentElement!
}

function resample(from: number[], columns: number): number[] {
    const to: number[] = []
    for (let i = 0; i < columns; i++) {
        const at = (i / Math.max(1, columns - 1)) * (from.length - 1)
        const j = Math.min(from.length - 2, Math.floor(at))
        to[i] = j < 0 ? from[0] : from[j] + (from[j + 1] - from[j]) * (at - j)
    }
    return to
}

// A soft round flake, drawn once and stamped at each flake's size.
function flakeSprite(): HTMLCanvasElement {
    const sprite = document.createElement('canvas')
    sprite.width = sprite.height = 32
    const c = sprite.getContext('2d')!
    const glow = c.createRadialGradient(16, 16, 0, 16, 16, 16)
    glow.addColorStop(0, 'rgb(255 255 255 / 1)')
    glow.addColorStop(0.45, 'rgb(255 255 255 / 0.85)')
    glow.addColorStop(1, 'rgb(255 255 255 / 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, 32, 32)
    return sprite
}
