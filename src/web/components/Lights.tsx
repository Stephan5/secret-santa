import {useId, useLayoutEffect, useRef, useState} from 'react'

// Christmas lights wound round the letters of a page's title (put in its
// h1): each word drawn again, exactly over it, as outlines, with a thin wire
// along them and small oblong bulbs in the tinsel colours along the wire,
// glowing, and the letters over them. (The h1's own text is what's read
// and laid out; this is only drawn, measured from it again whenever it
// changes size. Styled in styles.css.)
type Word = {text: string, x: number, y: number}

export function Lights() {
    const svg = useRef<SVGSVGElement>(null)
    const [words, setWords] = useState<Word[]>([])
    const [size, setSize] = useState({width: 0, height: 0})
    const glow = useId()

    useLayoutEffect(() => {
        const title = svg.current!.parentElement!
        let gone = false
        function measure() {
            if (gone) return
            setSize({width: title.offsetWidth, height: title.offsetHeight})
            const next = wordsOf(title)
            setWords(now => JSON.stringify(now) === JSON.stringify(next) ? now : next)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(title)
        document.fonts?.ready.then(measure)
        return () => { gone = true; observer.disconnect() }
    }, [])

    const drawn = words.map(({text, x, y}, i) => <text key={i} x={x} y={y}>{text}</text>)
    return (
        <svg ref={svg} className="lights" width={size.width} height={size.height} aria-hidden="true">
            <defs>
                <filter id={glow} x="-10%" y="-10%" width="120%" height="120%">
                    <feGaussianBlur stdDeviation="1.6" result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
            <g className="lights-wire">{drawn}</g>
            <g filter={`url(#${glow})`}>
                {[1, 2, 3, 4, 5].map(n => <g key={n} className={`lights-bulbs lights-bulbs-${n}`}>{drawn}</g>)}
            </g>
            {/* (the letters again, over the lights: so they're wound behind them, half of each bulb
                 showing round the edges, and none where the font's strokes overlap inside a letter) */}
            <g className="lights-letters">{drawn}</g>
        </svg>
    )
}

// Each word of the title's text, where it's set: its left, and its
// baseline, from the title's top left.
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
            if (rect) words.push({text: match[0], x: rect.left - origin.left, y: rect.top - origin.top + ascent})
        }
    }
    return words
}
