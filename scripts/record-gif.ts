import {execFileSync, spawnSync} from 'node:child_process'
import {mkdtempSync, rmSync, statSync, writeFileSync} from 'node:fs'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from '@playwright/test'
import {createApp} from '../src/api/app.ts'
import {createLocalServer} from '../src/api/local-server.ts'
import {MemoryStore} from '../src/api/store/memory.ts'

// Records the README's GIF of the front page (docs/home.gif): the page as it
// really runs, snow and all, from a while after it loads, so the drifts
// have had time to build up. Needs the site built (npm run build) and ffmpeg;
// gifsicle too, if it's there, to squeeze it smaller.
//
//   node scripts/record-gif.ts
//
//   OUT      default docs/home.gif
//   WIDTH    the window's width, default 900 (its height is the page's)
//   START    seconds after the page loads to start, default 16
//   SECONDS  how long, default 16
//   FPS      default 20. GIFs time frames in hundredths of a second, so
//            only rates that divide 100 (10, 20, 25, 50) play at true speed
//   COLOURS  in the palette, default 128: fewer is smaller, but bands the
//            glow in the sky
//   LOSSY    gifsicle's --lossy, default 40: 0 for none, higher is
//            smaller and grainier
const out = process.env.OUT ?? 'docs/home.gif'
const width = Number(process.env.WIDTH ?? 900)
const start = Number(process.env.START ?? 16)
const seconds = Number(process.env.SECONDS ?? 16)
const fps = Number(process.env.FPS ?? 20)
const colours = Number(process.env.COLOURS ?? 128)
const lossy = Number(process.env.LOSSY ?? 40)

if (!Number.isInteger(100 / fps)) console.warn(`At ${fps} fps the GIF won't play at true speed: try 10, 20, 25 or 50`)
if (spawnSync('ffmpeg', ['-version']).error) throw new Error('This needs ffmpeg')

const app = createApp({store: new MemoryStore()})
const server = await createLocalServer(app, 'dist')
await new Promise<void>(resolve => server.listen(0, resolve))
const url = `http://localhost:${(server.address() as AddressInfo).port}/`

const frames = mkdtempSync(join(tmpdir(), 'record-gif-'))
const browser = await chromium.launch()
try {
    // A new browser each time, so no snow's been kept from before
    const page = await browser.newPage({viewport: {width, height: 800}, reducedMotion: 'no-preference'})
    const loaded = Date.now()
    await page.goto(url)
    // (as strings: the scripts are type-checked without the DOM's types)
    await page.evaluate('document.fonts.ready')
    const height = await page.evaluate<number>('document.documentElement.scrollHeight')
    await page.setViewportSize({width, height})
    console.log(`Recording ${width}×${height}, from ${start}s to ${start + seconds}s after loading`)
    await page.waitForTimeout(start * 1000 - (Date.now() - loaded))

    // Chrome's screencast sends a frame each time the page paints (about
    // 60 a second), each with when it was painted; it's resampled to fps
    // below, so the GIF plays at the speed the page ran at
    const cdp = await page.context().newCDPSession(page)
    const shots: {time: number, data: string}[] = []
    cdp.on('Page.screencastFrame', ({data, metadata, sessionId}) => {
        shots.push({time: metadata.timestamp!, data})
        cdp.send('Page.screencastFrameAck', {sessionId}).catch(() => {})
    })
    await cdp.send('Page.startScreencast', {format: 'png', maxWidth: width, maxHeight: height})
    await page.waitForTimeout(seconds * 1000 + 250)
    await cdp.send('Page.stopScreencast')
    if (shots.length < seconds * fps) console.warn(`Only ${shots.length} frames painted, for ${seconds * fps} in the GIF: some repeat`)

    // For each of the GIF's frames, the last one painted by then
    for (let n = 0, i = 0; n < seconds * fps; n++) {
        while (i + 1 < shots.length && shots[i + 1].time - shots[0].time <= n / fps) i++
        writeFileSync(join(frames, `${String(n).padStart(4, '0')}.png`), Buffer.from(shots[i].data, 'base64'))
    }
} finally {
    await browser.close()
    server.close()
}

try {
    // One palette for the whole GIF, and ordered (Bayer) dithering, which
    // dithers a still pixel the same way every frame, so the background
    // doesn't shimmer and only what moves is stored again. A coarser Bayer
    // pattern (5) compresses better than finer ones.
    execFileSync('ffmpeg', [
        '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', join(frames, '%04d.png'),
        '-vf', `split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
        '-loop', '0', out,
    ], {stdio: 'inherit'})
} finally {
    rmSync(frames, {recursive: true, force: true})
}

if (spawnSync('gifsicle', ['--version']).error) console.warn('No gifsicle, so not squeezing it any smaller')
else execFileSync('gifsicle', ['-b', '-O3', ...(lossy ? [`--lossy=${lossy}`] : []), out], {stdio: 'inherit'})

console.log(`${out}: ${(statSync(out).size / 1e6).toFixed(1)} MB`)
