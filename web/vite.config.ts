import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Build from source so a fresh clone (Vercel) needs no `tsc -b` of the workspace first.
    alias: {
      '@fogmode/core': fileURLToPath(new URL('../packages/core/src/index.ts', import.meta.url)),
    },
  },
});
