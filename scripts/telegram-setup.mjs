#!/usr/bin/env node
// Phase 3.2: connect the Telegram bot to one stack.
//   1. Store the token from @BotFather (never echoed):
//        read -s TOKEN && aws ssm put-parameter --name /fogmode/dev/telegram/botToken --type SecureString --overwrite --value "$TOKEN" && unset TOKEN
//   2. AWS_PROFILE=fogmode node scripts/telegram-setup.mjs --prefix /fogmode/dev --webhook <TelegramWebhookUrl output>
// Creates <prefix>/telegram/webhookSecret (SecureString) if missing, registers the webhook with that secret, and prints
// the bot's username (for the TelegramBotUsername parameter). Neither the token nor the secret is printed.
import { randomBytes } from 'node:crypto';
import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const prefix = arg('prefix');
const webhook = arg('webhook');
if (!prefix?.startsWith('/') || !webhook?.startsWith('https://')) {
  console.error(
    'usage: node scripts/telegram-setup.mjs --prefix /fogmode/<stage> --webhook https://<api>/telegram/webhook',
  );
  process.exit(1);
}

const ssm = new SSMClient({ region: process.env.AWS_REGION ?? 'ap-south-1' });
const name = (n) => `${prefix}/telegram/${n}`;
const get = (n) =>
  ssm
    .send(new GetParameterCommand({ Name: name(n), WithDecryption: true }))
    .then((r) => r.Parameter.Value)
    .catch((e) => (e.name === 'ParameterNotFound' ? undefined : Promise.reject(e)));

const token = await get('botToken');
if (!token) {
  console.error(
    `${name('botToken')} not found. Store the @BotFather token first (see the top of this file).`,
  );
  process.exit(1);
}
let secret = await get('webhookSecret');
if (!secret) {
  secret = randomBytes(24).toString('base64url'); // allowed characters: A-Z a-z 0-9 _ -
  await ssm.send(
    new PutParameterCommand({ Name: name('webhookSecret'), Value: secret, Type: 'SecureString' }),
  );
  console.log(`Created ${name('webhookSecret')}.`);
}

const api = async (method, body) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`${method} failed: ${json.error_code} ${json.description}`);
  return json.result;
};

const me = await api('getMe');
await api('setWebhook', {
  url: webhook,
  secret_token: secret,
  allowed_updates: ['message', 'callback_query'],
});
await api('setMyCommands', {
  commands: [
    { command: 'on', description: 'Turn Fog Mode alerts on' },
    { command: 'stop', description: 'Pause Fog Mode alerts' },
    { command: 'help', description: 'How to use this bot' },
  ],
});
console.log(`Webhook set for @${me.username}.`);
console.log(`Deploy with TelegramBotUsername=${me.username} to switch on "Connect Telegram".`);
