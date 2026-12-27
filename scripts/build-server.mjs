// Bundles the server into dist/ so it runs with Node alone, without node_modules.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };
await build({ entryPoints: ['server/index.ts'], outfile: 'dist/server.mjs', bundle: true, platform: 'node', target: 'node22', format: 'esm', banner, external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'pg-native'], legalComments: 'linked', logLevel: 'warning' });

// The embedded database loads its own files from disk, so it stays a real package with only the parts we use.
const from = 'node_modules/@electric-sql/pglite', to = 'dist/node_modules/@electric-sql/pglite';
rmSync(to, { recursive: true, force: true });
mkdirSync(`${to}/dist/contrib`, { recursive: true });
for (const f of readdirSync(`${from}/dist`)) if (/^(index|chunk-.*|initdb)\.js$|\.wasm$|\.data$|^pg_trgm\.tar\.gz$/.test(f)) cpSync(`${from}/dist/${f}`, `${to}/dist/${f}`);
cpSync(`${from}/dist/contrib/pg_trgm.js`, `${to}/dist/contrib/pg_trgm.js`);
cpSync(`${from}/dist/fs`, `${to}/dist/fs`, { recursive: true, filter: (f) => !/\.(map|cjs|d\.c?ts)$/.test(f) });
for (const f of ['LICENSE', 'package.json']) cpSync(`${from}/${f}`, `${to}/${f}`);
cpSync('LICENSE', 'dist/LICENSE');
writeFileSync('dist/package.json', JSON.stringify({ name: 'techfluencers', version: JSON.parse(readFileSync('package.json', 'utf8')).version, type: 'module' }));
