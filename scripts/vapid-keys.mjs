#!/usr/bin/env node
// Phase 1.5: create the web-push (VAPID) key pair for one stack and store it in SSM.
//   AWS_PROFILE=fogmode node scripts/vapid-keys.mjs --prefix /fogmode/prod --subject mailto:you@example.com
// Writes <prefix>/vapid/publicKey (String), <prefix>/vapid/privateKey (SecureString), <prefix>/vapid/subject (String).
// The private key is never printed. Existing keys are kept unless --force: new keys invalidate every browser's
// subscription, so users would have to turn notifications on again.
import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { generateVAPIDKeys } from 'web-push';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const prefix = arg('prefix');
const subject = arg('subject');
const force = process.argv.includes('--force');
if (!prefix?.startsWith('/') || !subject || !/^(mailto:|https:\/\/)/.test(subject)) {
  console.error(
    'usage: node scripts/vapid-keys.mjs --prefix /fogmode/<stage> --subject mailto:you@example.com [--force]',
  );
  process.exit(1);
}

const ssm = new SSMClient({ region: process.env.AWS_REGION ?? 'ap-south-1' });
const name = (n) => `${prefix}/vapid/${n}`;
const exists = await ssm
  .send(new GetParameterCommand({ Name: name('publicKey') }))
  .then(() => true)
  .catch((e) => (e.name === 'ParameterNotFound' ? false : Promise.reject(e)));
if (exists && !force) {
  console.log(`${name('publicKey')} already exists; keeping it (pass --force to rotate).`);
  process.exit(0);
}

const { publicKey, privateKey } = generateVAPIDKeys();
const put = (n, Value, Type) =>
  ssm.send(new PutParameterCommand({ Name: name(n), Value, Type, Overwrite: true }));
await put('privateKey', privateKey, 'SecureString');
await put('publicKey', publicKey, 'String');
await put('subject', subject, 'String');
console.log(`Stored VAPID keys under ${prefix}/vapid/. Public key: ${publicKey}`);
