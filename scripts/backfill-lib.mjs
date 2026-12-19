// Pure: turns a captured RailRadar live response into replayable recordings. See backfill-recordings.mjs.
export function buildRecordings(fx) {
  if (fx.status !== 200 || !fx.body?.data)
    throw new Error('fixture is not a successful RailRadar live response');
  const d = fx.body.data;
  const trainNo = d.trainNumber;
  const startDate = d.startDate;
  const compact = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const note = (extra) => ({
    backfilled: true,
    reconstructedFrom: `RailRadar live response for ${trainNo} on ${startDate} (final status ${d.status}, lastUpdatedAt ${d.lastUpdatedAt}); ${extra}`,
  });

  const recs = [];
  const mk = (atMs, body, extra) =>
    recs.push({
      key: `recordings/${trainNo}/${startDate}/${compact(atMs)}.json`,
      rec: {
        provider: 'railradar',
        trainNo,
        startDate,
        fetchedAt: new Date(atMs).toISOString(),
        status: 200,
        ms: 0,
        ...note(extra),
        body,
      },
    });

  if (d.status === 'cancelled') {
    mk(
      Date.parse(d.lastUpdatedAt),
      fx.body,
      'the response itself, stamped at its own lastUpdatedAt',
    );
  } else if (d.status === 'completed') {
    const events = [];
    for (const s of d.route) {
      if (s.actualArrival)
        events.push({ at: Date.parse(s.actualArrival), s, kind: 'arrival', delay: s.delayArrival });
      if (s.actualDeparture)
        events.push({
          at: Date.parse(s.actualDeparture),
          s,
          kind: 'departure',
          delay: s.delayDeparture,
        });
    }
    events.sort((a, b) => a.at - b.at);
    if (!events.length)
      throw new Error('no per-station actuals in the response: cannot reconstruct. Stopping.');
    for (const e of events) {
      const body = structuredClone(fx.body);
      const r = body.data;
      // Only what was known at e.at: drop actuals/delays that had not happened yet.
      for (const s of r.route) {
        for (const [k, dk] of [
          ['actualArrival', 'delayArrival'],
          ['actualDeparture', 'delayDeparture'],
        ]) {
          if (s[k] && Date.parse(s[k]) > e.at) {
            s[k] = null;
            s[dk] = null;
          }
        }
      }
      const last = e.s.stationCode === d.route.at(-1).stationCode && e.kind === 'arrival';
      r.status = last ? 'completed' : 'running';
      r.delayMinutes = e.delay;
      r.lastUpdatedAt = new Date(e.at + 5.5 * 3600_000).toISOString().replace(/\.\d+Z$/, '+05:30');
      r.currentLocation = {
        stationCode: e.s.stationCode,
        stationName: e.s.stationName,
        sequence: e.s.sequence,
        status: e.kind === 'arrival' ? 'at-station' : 'departed',
        isHalt: e.s.isHalt,
        delayMinutes: e.delay,
      };
      r.previousHalt = undefined;
      mk(
        e.at,
        body,
        `${e.kind} at ${e.s.stationCode} at ${e.kind === 'arrival' ? e.s.actualArrival : e.s.actualDeparture} (${e.delay} min)`,
      );
    }
  } else {
    throw new Error(`status ${d.status} cannot be backfilled`);
  }

  return recs;
}
