import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'core', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
