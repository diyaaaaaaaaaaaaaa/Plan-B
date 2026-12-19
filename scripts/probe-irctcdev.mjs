// One call per irctc.dev endpoint; saves sanitized raw JSON to fixtures/irctcdev/. Never prints the key.
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { fromIni } from '@aws-sdk/credential-providers';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = 'https://api.irctc.dev';
const date = process.env.PROBE_DATE ?? '2026-12-19';
const future = process.env.PROBE_FUTURE ?? '22-12-2026';
const only = process.argv.slice(2);

const ssm = new SSMClient({ region: 'ap-south-1', credentials: fromIni({ profile: 'fogmode' }) });
const key = (
  await ssm.send(
    new GetParameterCommand({ Name: '/fogmode/dev/irctcdev/apiKey', WithDecryption: true }),
  )
).Parameter.Value;

const calls = [
  ['health', '/health'],
  ['search_CDG_NDLS', `/api/v1/trains/search?from=CDG&to=NDLS&date=${date}`],
  ['train_12006', '/api/v1/trains/12006'],
  ['train_15128', '/api/v1/trains/15128'],
  ['live_12420', `/api/v1/live/12420?date=${date}`],
  ['live_12006', `/api/v1/live/12006?date=${date}`],
  ['live_15128', `/api/v1/live/15128?date=${date}`],
  ['station_board_NDLS', '/api/v1/live/station/NDLS?hours=2'],
  ['search_NDLS_LKO', `/api/v1/trains/search?from=NDLS&to=LKO&date=${date}`],
  [
    'availability_12420',
    `/api/v1/trains/12420/availability?from=NDLS&to=LKO&date=${future}&class=CC&quota=GN`,
  ],
  [
    'chart_vacant_12420',
    `/api/v1/trains/12420/chart-vacant?boardingStation=NDLS&date=${date}&class=ALL`,
  ],
  ['fare_12420', '/api/v1/trains/12420/fare?from=NDLS&to=LKO&class=all&quota=GN'],
  ['cancelled', '/api/v1/trains/cancelled'],
];

mkdirSync('fixtures/irctcdev', { recursive: true });
for (const [name, path] of calls) {
  if (only.length && !only.includes(name)) continue;
  const t0 = Date.now();
  let status = 0,
    body,
    hdrs = {};
  try {
    const res = await fetch(BASE + path, {
      headers: { 'x-api-key': key, accept: 'application/json' },
    });
    status = res.status;
    const text = await res.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = { _nonJson: text.slice(0, 500) };
    }
    for (const [k, v] of res.headers)
      if (/credit|limit|quota|remaining|cache/i.test(k)) hdrs[k] = v;
  } catch (e) {
    body = { _error: String(e.message) };
  }
  const ms = Date.now() - t0;
  writeFileSync(
    `fixtures/irctcdev/${name}.json`,
    JSON.stringify(
      {
        request: { method: 'GET', path },
        status,
        fetchedAt: new Date().toISOString(),
        ms,
        usageHeaders: hdrs,
        body,
      },
      null,
      2,
    ),
  );
  const keys =
    body && typeof body === 'object' ? Object.keys(body).slice(0, 8).join(',') : typeof body;
  console.log(`${name}\t${status}\t${ms}ms\t${JSON.stringify(hdrs)}\tkeys: ${keys}`);
}
