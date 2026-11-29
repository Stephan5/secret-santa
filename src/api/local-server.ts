import {readFile, stat} from 'node:fs/promises'
import {createServer, type IncomingMessage, type Server} from 'node:http'
import {extname, join, normalize} from 'node:path'
import {brotliCompressSync, constants as zlib, gzipSync} from 'node:zlib'
import securityConfig from '../../infra/security-headers.json' with {type: 'json'}
import type {App} from './app.ts'

// What CloudFront does, in Node: /api/* to the API, everything else from
// the built site (if given), with the single-page app's index.html for any
// path that isn't a file, compressed, with the same security headers the
// distribution adds (infra/security-headers.json), so the end-to-end tests
// would catch a page breaking its content security policy. Locally it's
// CloudFront's stand-in; on Fly.io (server.ts) it's the real thing.

export type ServerOptions = {
    // A request header holding the client's address, set by a proxy in
    // front that overwrites whatever the client sent (Fly's Fly-Client-IP).
    // Without it, the address is the connection's own. Only for behind such
    // a proxy: anywhere else, a client could claim any address it liked.
    clientIpHeader?: string
}

const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.json': 'application/json',
    '.txt': 'text/plain; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
    '.woff2': 'font/woff2',
}

const compressible = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.webmanifest'])

// (well over the API's own limit, which answers 413 more helpfully)
const maxBodyBytes = 256 * 1024

const security = {
    'content-security-policy': securityConfig.contentSecurityPolicy,
    'referrer-policy': securityConfig.referrerPolicy,
    'x-robots-tag': securityConfig.robotsTag,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    // (ignored over plain HTTP, so harmless locally)
    'strict-transport-security': 'max-age=63072000',
}

class TooLarge extends Error {}

async function readBody(request: IncomingMessage): Promise<string | null> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
        size += (chunk as Buffer).length
        if (size > maxBodyBytes) throw new TooLarge()
        chunks.push(chunk as Buffer)
    }
    return chunks.length ? Buffer.concat(chunks).toString('utf8') : null
}

// Hashed assets never change, index.html must be checked every time (so a
// deploy shows at once), and the rest (favicons and so on) briefly.
function cacheControl(path: string): string {
    if (path.endsWith('.html')) return 'no-cache'
    if (path.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
    return 'public, max-age=300'
}

export async function createLocalServer(app: App, siteDir?: string, options: ServerOptions = {}): Promise<Server> {
    const clientIpHeader = options.clientIpHeader?.toLowerCase()
    // A built site doesn't change while it's served, so each file is
    // compressed once
    const compressed = new Map<string, Buffer>()

    function encoded(file: string, content: Buffer, encoding: 'br' | 'gzip'): Buffer {
        const key = `${encoding}:${file}`
        let result = compressed.get(key)
        if (!result) {
            result = encoding === 'br'
                ? brotliCompressSync(content, {params: {[zlib.BROTLI_PARAM_QUALITY]: 11}})
                : gzipSync(content, {level: 9})
            compressed.set(key, result)
        }
        return result
    }

    return createServer(async (request, response) => {
        try {
            const url = new URL(request.url ?? '/', 'http://localhost')
            if (url.pathname.startsWith('/api/')) {
                const headers: Record<string, string | undefined> = {}
                for (const [name, value] of Object.entries(request.headers)) {
                    headers[name] = Array.isArray(value) ? value.join(', ') : value
                }
                const result = await app({
                    method: request.method ?? 'GET',
                    path: url.pathname,
                    headers,
                    body: await readBody(request),
                    ip: (clientIpHeader && headers[clientIpHeader]?.trim()) || (request.socket.remoteAddress ?? null),
                })
                response.writeHead(result.status, {...security, ...result.headers}).end(result.body)
                return
            }
            if (!siteDir) {
                response.writeHead(404).end()
                return
            }
            // (normalize keeps it inside siteDir: no ../ survives a leading /)
            const path = normalize(decodeURIComponent(url.pathname))
            let file = join(siteDir, path)
            const isFile = await stat(file).then(s => s.isFile(), () => false)
            if (!isFile) file = join(siteDir, 'index.html')
            const ext = extname(file)
            let content: Buffer = await readFile(file)
            const headers: Record<string, string> = {
                ...security,
                'content-type': types[ext] ?? 'application/octet-stream',
                'cache-control': cacheControl(isFile ? path : '/index.html'),
            }
            if (compressible.has(ext)) {
                headers.vary = 'accept-encoding'
                const accepted = String(request.headers['accept-encoding'] ?? '')
                const encoding = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null
                if (encoding) {
                    content = encoded(file, content, encoding)
                    headers['content-encoding'] = encoding
                }
            }
            response.writeHead(200, headers).end(content)
        } catch (error) {
            // (a thrown error here would otherwise take the whole server down)
            if (response.headersSent) {
                response.destroy()
            } else if (error instanceof TooLarge) {
                response.writeHead(413, {'connection': 'close'}).end()
            } else if (error instanceof URIError) {
                response.writeHead(400).end()
            } else {
                console.error(error)
                response.writeHead(500).end()
            }
        }
    })
}
