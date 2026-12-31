import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-ses-feedback', passWithNoTests: true, include: ['src/**/*.test.ts'] },
});
