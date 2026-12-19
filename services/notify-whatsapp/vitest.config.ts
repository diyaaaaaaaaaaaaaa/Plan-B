import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-notify-whatsapp', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
