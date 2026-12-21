import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-notify-push', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
