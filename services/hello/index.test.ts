import { describe, expect, it } from 'vitest';
import { handler } from './index.js';

describe('hello handler', () => {
  it('returns ok JSON', async () => {
    const res = (await handler()) as {
      statusCode: number;
      body: string;
    };
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, service: 'fogmode' });
  });
});
