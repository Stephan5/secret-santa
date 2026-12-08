import {useId, useLayoutEffect, useRef, useState} from 'react'
import {wind, type Bulb, type Glyph} from '../lights.ts'

// Christmas lights wound round the letters of a page's title (put in its
// h1): a green wire wrapped round each letter (lights.ts), across the front
// and back behind, looping where it turns round an edge, with a teardrop
// bulb in a tinsel colour sticking out of each loop, drawn like the slip's
// doodles: an outline over a wash of colour that doesn't quite line up. To
// go behind, the letters are drawn again, exactly over themselves,
// cranberry shadow and all, between the back of the wire and the front.
// (The h1's own text is what's read and laid out; this is only drawn,
// measured from it again whenever it changes size. Styled in styles.css.)
type Word = {text: string, x: number, y: number}
type Layout = {words: Word[], lines: Glyph[][], size: number, width: number, height: number}

const colours = ['var(--tinsel-red)', 'var(--tinsel-green)', 'var(--tinsel-gold)', 'var(--tinsel-ice)', 'var(--tinsel-violet)']
// (a bulb, from its cap down: a teardrop, widest near the top, 170 to the em)
const teardrop = 'M0 5C-9 6-10 18 0 31 10 18 9 6 0 5Z'

export function Lights() {
    const svg = useRef<SVGSVGElement>(null)
    const [layout, setLayout] = useState<Layout>({words: [], lines: [], size: 0, width: 0, height: 0})
    const glow = useId()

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
    const bulb = ({x, y, angle}: Bulb, i: number) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${angle - 90}) scale(${size / 170})`} style={{fill: colours[i % colours.length]}}>
            <path className="lights-wash" d={teardrop} transform="translate(3 2)" />
            <path className="lights-bulb" d={teardrop} />
            <rect className="lights-cap" x="-3.5" y="-1" width="7" height="7" rx="1.5" />
        </g>
    )
    return (
        <svg ref={svg} className="lights" width={width} height={height} aria-hidden="true">
            <defs>
                <filter id={glow} x="-50%" y="-50%" width="200%" height="200%">
                    <feGaussianBlur stdDeviation={size / 40} result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
            {size > 0 && (
                <>
                    <g className="lights-wire lights-back">{strands.flatMap(s => s.back).map((d, i) => <path key={i} d={d} />)}</g>
                    <g filter={`url(#${glow})`}>{bulbs.map((b, i) => b.behind && bulb(b, i))}</g>
                    <g className="lights-shadow">{letters}</g>
                    <g className="lights-letters">{letters}</g>
                    <g className="lights-wire">{strands.flatMap(s => [...s.front, ...s.loops]).map((d, i) => <path key={i} d={d} />)}</g>
                    <g filter={`url(#${glow})`}>{bulbs.map((b, i) => !b.behind && bulb(b, i))}</g>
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
