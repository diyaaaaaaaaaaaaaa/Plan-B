// Bundles EVERY Lambda into .build/<name>/<entry>.mjs, one build approach for all services and both stacks.
// Why not SAM's own esbuild step: it copies a function folder to a temp dir, where workspace packages (@fogmode/*)
// cannot be resolved; and `build_in_source` needs `tsc -b` first plus a global esbuild. Here workspace packages are
// aliased to their sources (no dist/ needed) and SAM just zips the output (the template has no BuildMethod).
// Run before `sam build`:  npm run bundle
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

// name = folder under services/ and under .build/; entry = source file; the template's Handler is `<basename>.handler`.
const FUNCTIONS = [
  { name: 'hello', entry: 'services/hello/index.ts' },
  { name: 'api', entry: 'services/api/src/handler.ts' },
  { name: 'journeys', entry: 'services/journeys/src/handler.ts' },
  { name: 'poller', entry: 'services/poller/src/handler.ts' },
  { name: 'snapshotter', entry: 'services/recorder/src/snapshot-handler.ts' },
  { name: 'planb', entry: 'services/planb/src/handler.ts' },
  { name: 'recorder', entry: 'services/recorder/src/handler.ts' },
  { name: 'whatsapp-optin', entry: 'services/whatsapp-optin/src/handler.ts' },
  { name: 'twilio-inbound', entry: 'services/twilio-inbound/src/handler.ts' },
  { name: 'notify-email', entry: 'services/notify-email/src/handler.ts' },
  { name: 'notify-whatsapp', entry: 'services/notify-whatsapp/src/handler.ts' },
  { name: 'notify-push', entry: 'services/notify-push/src/handler.ts' },
  { name: 'email-optout', entry: 'services/email-optout/src/handler.ts' },
  { name: 'voice-notes', entry: 'services/voice-notes/src/handler.ts' },
  { name: 'notify-telegram', entry: 'services/notify-telegram/src/handler.ts' },
  { name: 'telegram-inbound', entry: 'services/telegram-inbound/src/handler.ts' },
  { name: 'ses-feedback', entry: 'services/ses-feedback/src/handler.ts' },
];

for (const { name, entry } of FUNCTIONS) {
  rmSync(`.build/${name}`, { recursive: true, force: true });
  const base = entry.split('/').at(-1).replace(/\.ts$/, '');
  await build({
    entryPoints: [entry],
    outfile: `.build/${name}/${base}.mjs`,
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
    logLevel: 'warning',
  });
  console.log(`bundled ${name}`);
}
