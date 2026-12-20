import { describe, expect, it } from 'vitest';
import type { LambdaClient } from '@aws-sdk/client-lambda';
import { lambdaChooser } from './chooser.js';

const client = (res: { FunctionError?: string; Payload?: Uint8Array }) => {
  const sent: { FunctionName?: string; Payload?: Uint8Array }[] = [];
  const c = {
    send: async (cmd: { input: { FunctionName?: string; Payload?: Uint8Array } }) => {
      sent.push(cmd.input);
      return res;
    },
  } as unknown as LambdaClient;
  return { c, sent };
};
const cmd = { userSub: 'u1', option: 2 as const, via: 'whatsapp' as const };

describe('lambdaChooser', () => {
  it('invokes the journeys function with the choose action and returns its answer', async () => {
    const answer = { ok: true, journeyId: 'j', chosen: { option: 2, trainNo: 'T2' } };
    const { c, sent } = client({ Payload: Buffer.from(JSON.stringify(answer)) });
    expect(await lambdaChooser('fn', c)(cmd)).toEqual(answer);
    expect(sent[0]!.FunctionName).toBe('fn');
    expect(JSON.parse(Buffer.from(sent[0]!.Payload!).toString())).toEqual({
      action: 'choose',
      command: cmd,
    });
  });
  it('a function error is "not available", never a crash', async () => {
    const { c } = client({ FunctionError: 'Unhandled' });
    expect(await lambdaChooser('fn', c)(cmd)).toEqual({ ok: false, reason: 'not_available' });
  });
});
