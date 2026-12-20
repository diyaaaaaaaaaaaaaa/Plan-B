// F2.7: fills the provider cache ahead of time for every train on the demo corridor, so a Plan B build or a poll at
// alert time only has to fetch availability and live status.
//
//   $env:AWS_PROFILE='fogmode'; node scripts/prefetch-corridor.mjs --dry-run
//   $env:AWS_PROFILE='fogmode'; node scripts/prefetch-corridor.mjs
//
// Options: --stage dev (table fogmode-<stage>, SSM /fogmode/<stage>)   --days 2   --from NDLS --to LKO
//          --legs 12006,15128   --rr-per-run 15
// It writes through the same cached providers the services use (CACHE# items, 7-day TTL), skips anything already
// cached, and stops before RailRadar's per-run cap, today's app budget or the monthly reserve. Needs `npx tsc -b`.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { istDate } from '../packages/core/dist/index.js';
import {
  corridorTrains,
  createAwsProviders,
  DynamoCache,
  planPrefetch,
  runPrefetch,
} from '../packages/providers/dist/index.js';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > -1 ? process.argv[i + 1] : d;
};
const dryRun = process.argv.includes('--dry-run');
const stage = arg('stage', 'dev');
const days = Number(arg('days', '2'));
const from = arg('from', 'NDLS');
const to = arg('to', 'LKO');
const legTrains = arg('legs', '12006,15128').split(',');
const rrPerRun = Number(arg('rr-per-run', '15'));
process.env.AWS_REGION ??= 'ap-south-1';
const table = `fogmode-${stage}`;

const providers = createAwsProviders({ ssmPrefix: `/fogmode/${stage}`, table, log: () => {} });
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const cache = new DynamoCache(ddb, table);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. which trains: the search for each day (irctc.dev, cached 1 h, paced)
const dates = Array.from({ length: days }, (_, i) => istDate(Date.now() + i * 86_400_000));
const found = [];
for (const [i, date] of dates.entries()) {
  if (i) await sleep(1000);
  found.push(await providers.irctcdev.searchBetween(from, to, date));
  console.log(`search ${from}->${to} ${date}: ${found.at(-1).length} trains`);
}
const candidates = corridorTrains(found, legTrains);
const tasks = planPrefetch({ interchange: from, dest: to, legTrains }, candidates);
console.log(
  `\n${candidates.length} corridor trains (deduped): ${candidates.map((c) => c.trainNo).join(' ')}`,
);

// 2. RailRadar usage from our own counters (app SK 'APP' + recorder SK 'COUNT'), today and this IST month
const today = istDate(Date.now());
const count = async (date) => {
  const get = async (SK) =>
    (
      await ddb.send(
        new GetCommand({ TableName: table, Key: { PK: `QUOTA#railradar#${date}`, SK } }),
      )
    ).Item?.count ?? 0;
  const [app, recorder] = await Promise.all([get('APP'), get('COUNT')]);
  return { app, recorder };
};
const monthDays = Array.from(
  { length: Number(today.slice(8)) },
  (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, '0')}`,
);
const perDay = await Promise.all(monthDays.map(count));
const todayC = perDay.at(-1);
// Daily: the app's own 20/day budget (SK APP). Monthly: everything we sent RailRadar, the recorder included.
const used = {
  today: todayC.app,
  month: perDay.reduce((a, c) => a + c.app + c.recorder, 0),
};
console.log(
  `RailRadar calls counted by us: today app ${todayC.app} (+ recorder ${todayC.recorder}), this month ${used.month} in total (plan: 500/month, 150 kept in reserve)`,
);

// 3. run
console.log(`\n${dryRun ? 'DRY RUN, no cache writes' : 'FETCHING'}:`);
const report = await runPrefetch(tasks, {
  isCached: async (key) => Boolean(await cache.get(key)),
  exec: async (t) => {
    const p = providers[t.provider];
    await p[t.method](...t.args);
  },
  railradarUsed: used,
  limits: { perRun: rrPerRun, daily: 18, monthly: 500, monthlyReserve: 150 },
  irctcGapMs: 7000,
  sleep,
  dryRun,
  log: console.log,
});

console.log(`
${dryRun ? 'Would make' : 'Made'}: RailRadar ${report.calls.railradar} (allowed this run: ${report.railradarAllowance}), irctc.dev ${report.calls.irctcdev} (+${dates.length} searches above)
Already cached: ${report.cached}   Failed: ${report.failed.length}   Deferred to a later run: ${report.deferred.length}${report.stoppedBy ? ` (stopped by ${report.stoppedBy})` : ''}`);
if (report.deferred.length)
  console.log('Deferred: ' + report.deferred.map((t) => t.label).join(', '));
