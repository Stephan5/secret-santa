import {build, type BuildOptions} from 'esbuild'

// Bundles the API, AWS SDK and all, into one file each way it runs:
//
// - the Lambda: dist-api/index.mjs, which Terraform zips and deploys
//   (handler index.handler)
// - the Node server (src/api/server.ts) for Fly.io: dist-server/server.mjs,
//   which the Dockerfile copies in beside dist/, needing nothing else
const common: BuildOptions = {
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    minify: true,
    sourcemap: true,
    legalComments: 'none',
    // (some of the SDK's dependencies are CommonJS and require() Node's own
    // modules, which an ES module bundle has to be given a require for)
    banner: {js: "import {createRequire} from 'node:module'; const require = createRequire(import.meta.url);"},
}

await Promise.all([
    build({...common, entryPoints: ['src/api/lambda.ts'], outfile: 'dist-api/index.mjs'}),
    build({...common, entryPoints: ['src/api/server.ts'], outfile: 'dist-server/server.mjs'}),
])
