import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type { ChooseAlternativeResult } from '@fogmode/core';
import type { Chooser } from './commands.js';

/** A7 transport: a synchronous Lambda invoke of the journeys function, `{ action: 'choose', command }`. */
export function lambdaChooser(functionName: string, client = new LambdaClient({})): Chooser {
  return async (command) => {
    const r = await client.send(
      new InvokeCommand({
        FunctionName: functionName,
        InvocationType: 'RequestResponse',
        Payload: Buffer.from(JSON.stringify({ action: 'choose', command })),
      }),
    );
    if (r.FunctionError || !r.Payload) return { ok: false, reason: 'not_available' };
    return JSON.parse(Buffer.from(r.Payload).toString('utf-8')) as ChooseAlternativeResult;
  };
}
