import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-twilio-inbound', include: ['src/**/*.test.ts'] },
});
