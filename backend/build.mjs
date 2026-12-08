/*
 * Builds the API into one plain JavaScript file, backend/dist/server.js, so that production
 * runs on Node and the packages under "dependencies" alone: no TypeScript, no tsx, nothing
 * from "devDependencies". The shared rules (a TypeScript workspace package) are built into the
 * file; the real packages (express, mongodb, …) stay outside it and are read from node_modules.
 *
 * `npm run build` type-checks first: this step only translates, it does not check.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { dependencies } = JSON.parse(readFileSync(here('./package.json'), 'utf8'));

await build({
  entryPoints: [here('./src/server.ts')],
  outfile: here('./dist/server.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Everything this package installs for real is left as an import. The workspace's own
  // packages are TypeScript source, so they are built in.
  external: Object.keys(dependencies).filter((name) => !name.startsWith('@delta-hrms/')),
  // So an error in production names the line of the source, not of the built file.
  sourcemap: true,
  // config.ts reads this: the built server is the production one.
  define: { __DELTA_BUILT__: 'true' },
  legalComments: 'none',
  logLevel: 'info',
});
