import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-notify-email', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
