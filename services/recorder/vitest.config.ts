import { defineProject } from 'vitest/config';
export default defineProject({ test: { name: 'svc-recorder', include: ['src/**/*.test.ts'] } });
