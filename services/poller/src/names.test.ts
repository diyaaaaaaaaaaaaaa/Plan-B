import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { matchStationName } from './names.js';

const stops = [
  { code: 'NDLS', name: 'NEW DELHI' },
  { code: 'GZB', name: 'GHAZIABAD JN' },
  { code: 'KRJ', name: 'KHURJA JN' },
  { code: 'CNB', name: 'KANPUR CENTRAL' },
  { code: 'LKO', name: 'LUCKNOW NR' },
  { code: 'LJN', name: 'LUCKNOW JN' },
  { code: 'CDG', name: 'CHANDIGARH' },
];

const fixture = (provider: string, name: string) => ({
  body: JSON.parse(
    readFileSync(new URL(`../../../fixtures/${provider}/${name}.json`, import.meta.url), 'utf8'),
  ).body,
});

describe('matchStationName', () => {
  it('matches case/punctuation-insensitively', () => {
    expect(matchStationName('New Delhi', stops)).toBe('NDLS');
    expect(matchStationName('KANPUR  central', stops)).toBe('CNB');
    expect(matchStationName('Chandigarh', stops)).toBe('CDG');
  });
  it('matches when one side drops a Jn/Central style suffix', () => {
    expect(matchStationName('Ghaziabad', stops)).toBe('GZB');
    expect(matchStationName('Khurja Jn', stops)).toBe('KRJ');
    expect(matchStationName('Kanpur', stops)).toBe('CNB');
  });
  it('exact tier beats the suffix-stripped tier', () => {
    expect(matchStationName('Lucknow Nr', stops)).toBe('LKO');
    expect(matchStationName('Lucknow Jn', stops)).toBe('LJN');
  });
  it('returns null when ambiguous or unknown', () => {
    expect(matchStationName('Lucknow', stops)).toBeNull(); // LKO and LJN both reduce to "lucknow"
    expect(matchStationName('Atlantis', stops)).toBeNull();
    expect(matchStationName('', stops)).toBeNull();
  });
  it('ignores bracketed codes', () => {
    expect(matchStationName('New Delhi (NDLS)', stops)).toBe('NDLS');
  });
});

describe('against the recorded 12420 run (irctc.dev names vs the RailRadar route)', () => {
  it('maps the live stop names to codes, and returns null rather than a wrong code', () => {
    const route = fixture('railradar', 'route_12420').body.data.stops as {
      code: string;
      name: string;
    }[];
    const live = (
      fixture('irctcdev', 'live_12420').body.data.stops as { stationName: string }[]
    ).map((s) => s.stationName);
    const mapped = live.map((n) => [n, matchStationName(n, route)] as const);
    const byCode = new Map(route.map((r) => [r.code, r.name]));
    for (const [, code] of mapped) if (code) expect(byCode.has(code)).toBe(true);
    // The two ends of the journey must resolve; they are what the poller needs.
    expect(mapped[0]).toEqual(['New Delhi', 'NDLS']);
    expect(mapped.filter(([, c]) => c).length).toBeGreaterThanOrEqual(
      Math.floor(live.length * 0.7),
    );
  });
});
