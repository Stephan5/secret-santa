import assert from 'node:assert/strict'
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, before, describe, it} from 'node:test'
import type {App} from './app.ts'
import type {ApiRequest} from './http.ts'
import {createLocalServer, type ServerOptions} from './local-server.ts'

// The server in front of the API: whose address the API is given, and that
// bad requests are turned away without taking it down.

async function serve(options?: ServerOptions, siteDir?: string) {
    const seen: ApiRequest[] = []
    const app: App = async request => {
        seen.push(request)
        return {status: 200, headers: {'content-type': 'application/json'}, body: '{}'}
    }
    const server = await createLocalServer(app, siteDir, options)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    return {seen, url, close: () => new Promise(resolve => server.close(resolve))}
}

describe('the client address', () => {
    it("is the connection's, whatever the request claims, by default", async () => {
        const {seen, url, close} = await serve()
        try {
            await fetch(`${url}/api/health`, {headers: {'fly-client-ip': '203.0.113.7'}})
            assert.equal(seen[0].ip, '127.0.0.1')
        } finally {
            await close()
        }
    })

    it("is the proxy's header, when told to trust it", async () => {
        const {seen, url, close} = await serve({clientIpHeader: 'Fly-Client-IP'})
        try {
            await fetch(`${url}/api/health`, {headers: {'fly-client-ip': '2001:db8::1'}})
            assert.equal(seen[0].ip, '2001:db8::1')
        } finally {
            await close()
        }
    })

    it("falls back to the connection's when the header is missing", async () => {
        const {seen, url, close} = await serve({clientIpHeader: 'fly-client-ip'})
        try {
            await fetch(`${url}/api/health`)
            assert.equal(seen[0].ip, '127.0.0.1')
        } finally {
            await close()
        }
    })
})

describe('the server', () => {
    let server: Awaited<ReturnType<typeof serve>>
    let site: string
    before(async () => {
        site = await mkdtemp(join(tmpdir(), 'site-'))
        await mkdir(join(site, 'assets'))
        await writeFile(join(site, 'index.html'), '<!doctype html><title>Secret Santa</title>')
        await writeFile(join(site, 'assets', 'index-abc123.js'), 'console.log("ho ho ho")\n'.repeat(100))
        await writeFile(join(site, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
        server = await serve(undefined, site)
    })
    after(async () => {
        await server.close()
        await rm(site, {recursive: true})
    })

    it('adds the security headers to API responses', async () => {
        const response = await fetch(`${server.url}/api/health`)
        assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/)
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
        assert.equal(response.headers.get('content-type'), 'application/json')
    })

    it('turns away an enormous body without reading it all', async () => {
        const response = await fetch(`${server.url}/api/groups`, {method: 'POST', body: 'x'.repeat(1024 * 1024)})
        assert.equal(response.status, 413)
    })

    it("serves index.html for a path that isn't a file, never cached", async () => {
        const response = await fetch(`${server.url}/g/some-group/admin`)
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'no-cache')
        assert.match(await response.text(), /Secret Santa/)
    })

    it('caches hashed assets for good, and the rest briefly', async () => {
        const asset = await fetch(`${server.url}/assets/index-abc123.js`)
        assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
        const favicon = await fetch(`${server.url}/favicon.svg`)
        assert.equal(favicon.headers.get('cache-control'), 'public, max-age=300')
    })

    it('compresses text for browsers that take it', async () => {
        const asset = `${server.url}/assets/index-abc123.js`
        for (const [accepted, expected] of [['gzip, deflate, br', 'br'], ['gzip', 'gzip'], ['identity', null]]) {
            // (fetch undoes the encoding)
            const response = await fetch(asset, {headers: {'accept-encoding': accepted!}})
            assert.equal(response.headers.get('content-encoding'), expected, accepted!)
            assert.equal(response.headers.get('vary'), 'accept-encoding')
            assert.match(await response.text(), /ho ho ho/)
        }
        const svg = await fetch(`${server.url}/favicon.svg`, {headers: {'accept-encoding': 'br'}})
        assert.equal(svg.headers.get('content-encoding'), 'br')
    })

    it('survives a path that is not valid percent-encoding', async () => {
        const bad = await fetch(`${server.url}/%E0%A4%A`)
        assert.equal(bad.status, 400)
        assert.equal((await fetch(`${server.url}/api/health`)).status, 200)
    })
})
