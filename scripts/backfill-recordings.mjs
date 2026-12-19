// Backfills S3 recordings for a past, completed RailRadar run so it can be replayed.
// Source = a real RailRadar live response already captured in fixtures/ (no API call, no key, nothing invented):
//  - a completed run with per-station actuals becomes one reading per recorded actual (arrival or departure) at that
//    actual time; at each reading every actual that had not happened yet is removed, everything else is kept as the
//    provider sent it;
//  - a cancelled run becomes one recording at the response's own lastUpdatedAt.
// Every recording is tagged backfilled:true so the UI/writeup can say "reconstructed from per-station actuals".
// Usage: node scripts/backfill-recordings.mjs <fixture.json> [--write] [--bucket B] [--profile P]
// Without --write it only prints the plan.
import { readFileSync } from 'node:fs';
import { buildRecordings } from './backfill-lib.mjs';

const file = process.argv[2];
const write = process.argv.includes('--write');
const arg = (k, d) =>
  process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d;
const bucket = arg('bucket', 'fogmode-dev-289663675998-ap-south-1');
const profile = arg('profile', 'fogmode');
if (!file) throw new Error('usage: node scripts/backfill-recordings.mjs <fixture.json> [--write]');

const fx = JSON.parse(readFileSync(file, 'utf8'));
const recs = buildRecordings(fx);
const { trainNumber: trainNo, startDate } = fx.body.data;
for (const { key, rec } of recs) console.log(key, '|', rec.reconstructedFrom.split('; ').at(-1));
console.log(`${recs.length} recording(s) for ${trainNo} ${startDate}`);

if (write) {
  const { S3Client, PutObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3');
  const { fromIni } = await import('@aws-sdk/credential-providers');
  const s3 = new S3Client({ region: 'ap-south-1', credentials: fromIni({ profile }) });
  for (const { key, rec } of recs) {
    const exists = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).then(
      () => true,
      () => false,
    );
    if (exists) {
      console.log('skip (exists)', key);
      continue;
    }
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: JSON.stringify(rec),
        ContentType: 'application/json',
      }),
    );
    console.log('wrote', key);
  }
}
