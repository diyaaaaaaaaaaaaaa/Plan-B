import { defineProject } from 'vitest/config';
export default defineProject({ test: { name: 'svc-api', include: ['src/**/*.test.ts'] } });
