import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'notify', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
