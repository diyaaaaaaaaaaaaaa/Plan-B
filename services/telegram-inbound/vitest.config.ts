import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-telegram-inbound', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
