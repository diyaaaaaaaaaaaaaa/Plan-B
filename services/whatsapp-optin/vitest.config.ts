import { defineProject } from 'vitest/config';
export default defineProject({
  test: { name: 'svc-whatsapp-optin', include: ['src/**/*.test.ts'] },
});
