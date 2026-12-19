import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-email-optout', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
