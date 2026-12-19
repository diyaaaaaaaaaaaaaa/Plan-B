// irctc.dev reports station NAMES only. Map them to codes using the train's schedule (RailRadar, cached 7 days).
// Tiers, first unique hit wins; an ambiguous or missing match returns null (never guess a station).

const SUFFIXES = new Set([
  'jn',
  'jct',
  'junction',
  'cantt',
  'cantonment',
  'central',
  'city',
  'terminal',
  'terminus',
  'nr',
  'ner',
  'cstm',
]);

const tokens = (name: string): string[] =>
  name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ') // "Delhi (NZM)"
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

const full = (name: string): string => tokens(name).join(' ');
const core = (name: string): string => {
  const t = tokens(name);
  const kept = t.filter((w) => !SUFFIXES.has(w));
  return (kept.length ? kept : t).join(' ');
};

export interface NamedStation {
  code: string;
  name: string;
}

export function matchStationName(name: string, stops: NamedStation[]): string | null {
  const tiers: ((s: string) => string)[] = [full, core];
  for (const norm of tiers) {
    const want = norm(name);
    if (!want) return null;
    const hits = stops.filter((s) => norm(s.name) === want);
    if (hits.length === 1) return hits[0]!.code;
    if (hits.length > 1) return null; // ambiguous
  }
  return null;
}
