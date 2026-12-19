import { defineProject } from 'vitest/config';
export default defineProject({ test: { name: 'svc-poller', include: ['src/**/*.test.ts'] } });
