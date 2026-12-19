// One call per RailRadar endpoint (free plan = 500/month!). Saves sanitized raw JSON to fixtures/railradar/. Never prints the key.
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { fromIni } from '@aws-sdk/credential-providers';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = 'https://api.railradar.in/v1';
const date = process.env.PROBE_DATE ?? '2026-12-19';
const only = process.argv.slice(2);

const ssm = new SSMClient({ region: 'ap-south-1', credentials: fromIni({ profile: 'fogmode' }) });
const key = (
  await ssm.send(
    new GetParameterCommand({ Name: '/fogmode/dev/railradar/apiKey', WithDecryption: true }),
  )
).Parameter.Value;

const calls = [
  ['train_12006', '/trains/12006'],
  ['live_12006', `/trains/12006/live?date=${date}`],
  ['live_15128', `/trains/15128/live?date=${date}`],
  ['between_NDLS_LKO', `/trains/between/NDLS/LKO?date=${date}`],
  ['station_live_NDLS', '/stations/NDLS/live?hours=2'],
  ['route_12420', '/trains/12420/route?stops=true'],
  ['coach_position_12420_NDLS', '/trains/12420/coaches/NDLS'],
  ['coaches_12420', '/trains/12420/coaches'],
  ['exceptions_cancelled', '/trains/exceptions?type=cancelled'],
];

mkdirSync('fixtures/railradar', { recursive: true });
for (const [name, path] of calls) {
  if (only.length && !only.includes(name)) continue;
  const t0 = Date.now();
  let status = 0,
    body,
    hdrs = {};
  try {
    const res = await fetch(BASE + path, {
      headers: { Authorization: `Bearer ${key}`, accept: 'application/json' },
    });
    status = res.status;
    const text = await res.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = { _nonJson: text.slice(0, 500) };
    }
    for (const [k, v] of res.headers) if (/ratelimit|retry-after/i.test(k)) hdrs[k] = v;
  } catch (e) {
    body = { _error: String(e.message) };
  }
  const ms = Date.now() - t0;
  writeFileSync(
    `fixtures/railradar/${name}.json`,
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
  console.log(
    `${name}\t${status}\t${ms}ms\t${JSON.stringify(hdrs)}\tkeys: ${body && typeof body === 'object' ? Object.keys(body).slice(0, 6).join(',') : typeof body}`,
  );
}
