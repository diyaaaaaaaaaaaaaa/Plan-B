import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-notify-telegram', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
