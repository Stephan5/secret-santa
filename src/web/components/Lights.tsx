import {useId, useLayoutEffect, useRef, useState} from 'react'
import {coil, type Line} from '../lights.ts'

// Christmas lights wound round a page's title (put in its h1): a green
// wire coiled round each line of it (lights.ts), across the front of the
// letters and back behind them, with teardrop bulbs in the tinsel colours
// on it, glowing. To go behind, the letters are drawn again, exactly over
// themselves, cranberry shadow and all, between the back of the coil and
// the front. (The h1's own text is what's read and laid out; this is only
// drawn, measured from it again whenever it changes size. Styled in
// styles.css.)
type Word = {text: string, x: number, y: number, width: number}

const colours = ['var(--tinsel-red)', 'var(--tinsel-green)', 'var(--tinsel-gold)', 'var(--tinsel-ice)', 'var(--tinsel-violet)']

export function Lights() {
    const svg = useRef<SVGSVGElement>(null)
    const [layout, setLayout] = useState({words: [] as Word[], size: 0, width: 0, height: 0})
    const glow = useId()

    useLayoutEffect(() => {
        const title = svg.current!.parentElement!
        let gone = false
        function measure() {
            if (gone) return
            const next = {words: wordsOf(title), size: parseFloat(getComputedStyle(title).fontSize), width: title.offsetWidth, height: title.offsetHeight}
            setLayout(now => JSON.stringify(now) === JSON.stringify(next) ? now : next)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(title)
        document.fonts?.ready.then(measure)
        return () => { gone = true; observer.disconnect() }
    }, [])

    const {words, size, width, height} = layout
    const passes = linesOf(words).flatMap(line => coil(line, size))
    const letters = words.map(({text, x, y}, i) => <text key={i} x={x} y={y}>{text}</text>)
    // (a bulb, hanging from its cap: a teardrop, widest near the top)
    const bulb = (i: number, {x, y, angle}: {x: number, y: number, angle: number}) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${angle - 90}) scale(${size / 100})`} style={{fill: colours[i % colours.length]}}>
            <path d="M0 4C-10 6-11 20 0 34 11 20 10 6 0 4Z" />
            <ellipse cx="-3.5" cy="13" rx="2" ry="4.5" fill="#fff" opacity="0.5" />
            <rect className="lights-cap" x="-3.5" y="-1" width="7" height="6" rx="1.5" />
        </g>
    )
    const strand = (front: boolean) => (
        <>
            {passes.map((pass, i) => pass.front === front && <path key={i} className="lights-wire" d={pass.path} />)}
            <g filter={`url(#${glow})`}>{passes.map((pass, i) => pass.front === front && bulb(i, pass.bulb))}</g>
        </>
    )
    return (
        <svg ref={svg} className="lights" width={width} height={height} aria-hidden="true">
            <defs>
                <filter id={glow} x="-50%" y="-50%" width="200%" height="200%">
                    <feGaussianBlur stdDeviation={size / 25} result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
            {size > 0 && (
                <>
                    <g className="lights-back">{strand(false)}</g>
                    <g className="lights-shadow">{letters}</g>
                    <g className="lights-letters">{letters}</g>
                    <g className="lights-front">{strand(true)}</g>
                </>
            )}
        </svg>
    )
}

// The words, a line at a time: from the left of its first to the right of
// its last, on its baseline.
function linesOf(words: Word[]): Line[] {
    const lines: Line[] = []
    for (const {x, y, width} of words) {
        const line = lines.find(l => Math.abs(l.baseline - y) < 1)
        if (line) {
            line.left = Math.min(line.left, x)
            line.right = Math.max(line.right, x + width)
        } else {
            lines.push({left: x, right: x + width, baseline: y})
        }
    }
    return lines
}

// Each word of the title's text, where it's set: its left, its baseline,
// and how wide it is, from the title's top left.
function wordsOf(title: HTMLElement): Word[] {
    const origin = title.getBoundingClientRect()
    const style = getComputedStyle(title)
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return []
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const ascent = context.measureText('Hg').fontBoundingBoxAscent
    const words: Word[] = []
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.closest('svg')) continue
        for (const match of node.textContent!.matchAll(/\S+/g)) {
            const range = document.createRange()
            range.setStart(node, match.index)
            range.setEnd(node, match.index + match[0].length)
            // shortcut: a word broken over two lines is drawn whole on the first; break it by its rects if long names ever wrap mid-word
            const rect = range.getClientRects()[0]
            if (rect) words.push({text: match[0], x: rect.left - origin.left, y: rect.top - origin.top + ascent, width: rect.width})
        }
    }
    return words
}
