// Bundles Lambdas that import workspace packages (@fogmode/*) into .build/<name>/handler.mjs.
// SAM's own esbuild step copies a function folder to a temp dir, where workspace packages cannot be resolved,
// so these functions are bundled here and SAM just zips the output (no BuildMethod). Run before `sam build`.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const FUNCTIONS = [
  'journeys',
  'poller',
  'whatsapp-optin',
  'twilio-inbound',
  'notify-email',
  'notify-whatsapp',
  'email-optout',
];

for (const name of FUNCTIONS) {
  rmSync(`.build/${name}`, { recursive: true, force: true });
  await build({
    entryPoints: [`services/${name}/src/handler.ts`],
    outfile: `.build/${name}/handler.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
    sourcemap: true,
    alias: {
      '@fogmode/core': './packages/core/src/index.ts',
      '@fogmode/providers': './packages/providers/src/index.ts',
      '@fogmode/notify': './packages/notify/src/index.ts',
    },
    banner: {
      js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
    },
    logLevel: 'info',
  });
}
