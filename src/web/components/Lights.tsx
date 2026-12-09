import {useId, useLayoutEffect, useRef, useState} from 'react'
import {wind, type Bulb, type Glyph} from '../lights.ts'

// Christmas lights wound round the letters of a page's title (put in its
// h1): a dark green wire wrapped round them (lights.ts), across the front
// and back behind, with bulbs along it that look lit: glass with a hot white
// core going to its colour, a shine on it, a green socket, and their light
// spilling round them. To go behind, the letters are drawn again, exactly
// over themselves, cranberry shadow and all, between the back of the wire
// and the front. (The h1's own text is what's read and laid out; this is
// only drawn, measured from it again whenever it changes size. Styled in
// styles.css.)
type Word = {text: string, x: number, y: number}
type Layout = {words: Word[], lines: Glyph[][], size: number, width: number, height: number}

const colours = ['var(--tinsel-red)', 'var(--tinsel-green)', 'var(--tinsel-gold)', 'var(--tinsel-ice)', 'var(--tinsel-violet)']
// (a bulb, from its socket down to its tip: glass widest near the socket,
// 150 to the em, and its middle, where its light comes from)
const glass = 'M-4 6C-10 9-11 20 0 33C11 20 10 9 4 6Z'
const middle = 17

export function Lights() {
    const svg = useRef<SVGSVGElement>(null)
    const [layout, setLayout] = useState<Layout>({words: [], lines: [], size: 0, width: 0, height: 0})
    const id = useId()

    useLayoutEffect(() => {
        const title = svg.current!.parentElement!
        let gone = false
        function measure() {
            if (gone) return
            const next = {...measured(title), width: title.offsetWidth, height: title.offsetHeight}
            setLayout(now => JSON.stringify(now) === JSON.stringify(next) ? now : next)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(title)
        document.fonts?.ready.then(measure)
        return () => { gone = true; observer.disconnect() }
    }, [])

    const {words, lines, size, width, height} = layout
    const strands = lines.map(line => wind(line, size))
    const letters = words.map(({text, x, y}, i) => <text key={i} x={x} y={y}>{text}</text>)
    const bulbs = strands.flatMap(s => s.bulbs)
    // (no smaller than on a 40px title, or on a phone they're only specks)
    const scale = Math.max(size, 40) / 150
    const bulb = ({x, y, angle}: Bulb, i: number) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${angle - 90}) scale(${scale})`}>
            <path d={glass} fill={`url(#${id}-glass-${i % colours.length})`} />
            <ellipse className="lights-shine" cx="-3.5" cy="14" rx="1.5" ry="4.5" transform="rotate(12 -3.5 14)" />
            <rect className="lights-socket" x="-4.5" y="-2" width="9" height="9" rx="2" />
        </g>
    )
    // (its light, round the middle of it)
    const halo = ({x, y, angle}: Bulb, i: number) => {
        const a = angle * Math.PI / 180
        return <circle key={i} cx={x + Math.cos(a) * middle * scale} cy={y + Math.sin(a) * middle * scale} r={size * 0.24} fill={`url(#${id}-halo-${i % colours.length})`} />
    }
    const fronts = strands.flatMap(s => s.front).map((d, i) => <path key={i} d={d} />)
    return (
        <svg ref={svg} className="lights" width={width} height={height} aria-hidden="true">
            <defs>
                {colours.map((colour, n) => (
                    <g key={n}>
                        <radialGradient id={`${id}-glass-${n}`} cx="0.45" cy="0.55" r="0.65">
                            <stop offset="0" style={{stopColor: '#fff'}} />
                            <stop offset="0.3" style={{stopColor: `color-mix(in srgb, ${colour} 50%, #fff)`}} />
                            <stop offset="0.75" style={{stopColor: colour}} />
                            <stop offset="1" style={{stopColor: `color-mix(in srgb, ${colour} 70%, #000)`}} />
                        </radialGradient>
                        <radialGradient id={`${id}-halo-${n}`}>
                            <stop offset="0" style={{stopColor: colour, stopOpacity: 0.22}} />
                            <stop offset="1" style={{stopColor: colour, stopOpacity: 0}} />
                        </radialGradient>
                    </g>
                ))}
            </defs>
            {size > 0 && (
                <>
                    <g className="lights-wire lights-back">{strands.flatMap(s => s.back).map((d, i) => <path key={i} d={d} />)}</g>
                    <g>{bulbs.map((b, i) => b.behind && bulb(b, i))}</g>
                    <g className="lights-shadow">{letters}</g>
                    <g className="lights-letters">{letters}</g>
                    <g className="lights-halo">{bulbs.map(halo)}</g>
                    <g className="lights-wire">{fronts}</g>
                    <g className="lights-wire lights-twist">{fronts}</g>
                    <g>{bulbs.map((b, i) => !b.behind && bulb(b, i))}</g>
                </>
            )}
        </svg>
    )
}

// The title's words, where they're set, to draw them again (their left,
// and their baseline), and the ink of each letter in them, a line at a
// time, from the title's top left; and its font size.
function measured(title: HTMLElement): Omit<Layout, 'width' | 'height'> {
    const origin = title.getBoundingClientRect()
    const style = getComputedStyle(title)
    const size = parseFloat(style.fontSize)
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return {words: [], lines: [], size: 0}
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const ascent = context.measureText('Hg').fontBoundingBoxAscent
    const words: Word[] = []
    const lines = new Map<number, Glyph[]>()
    const at = (node: Node, start: number, end: number) => {
        const range = document.createRange()
        range.setStart(node, start)
        range.setEnd(node, end)
        // shortcut: a word broken over two lines is drawn whole on the first; break it by its rects if long names ever wrap mid-word
        return range.getClientRects()[0]
    }
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.closest('svg')) continue
        for (const match of node.textContent!.matchAll(/\S+/g)) {
            const rect = at(node, match.index, match.index + match[0].length)
            if (!rect) continue
            const baseline = Math.round(rect.top - origin.top + ascent)
            words.push({text: match[0], x: rect.left - origin.left, y: baseline})
            const line = lines.get(baseline) ?? []
            lines.set(baseline, line)
            let offset = match.index
            for (const char of match[0]) {
                const box = at(node, offset, offset + char.length)
                offset += char.length
                if (!box) continue
                const ink = context.measureText(char)
                const x = box.left - origin.left
                line.push({left: x - ink.actualBoundingBoxLeft, right: x + ink.actualBoundingBoxRight, top: baseline - ink.actualBoundingBoxAscent, bottom: baseline + ink.actualBoundingBoxDescent})
            }
        }
    }
    return {words, lines: [...lines.values()], size}
}
