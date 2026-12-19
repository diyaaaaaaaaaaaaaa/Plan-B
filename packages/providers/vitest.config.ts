import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'providers', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
