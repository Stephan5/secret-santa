import {build} from 'esbuild'

// Bundles the server (src/api/server.ts) into dist-server/server.mjs, which
// the Dockerfile copies in beside dist/, needing nothing else; and the
// one-off import from the old DynamoDB table (src/api/import.ts) beside it.
await build({
    entryPoints: {server: 'src/api/server.ts', import: 'src/api/import.ts'},
    outdir: 'dist-server',
    outExtension: {'.js': '.mjs'},
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    minify: true,
    sourcemap: true,
    legalComments: 'none',
})
