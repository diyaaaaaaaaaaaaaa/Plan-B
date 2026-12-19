import { readFileSync } from 'node:fs';

export interface Fixture {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Load a recorded response from /fixtures (never calls a real API). */
export function fixture(provider: 'irctcdev' | 'railradar', name: string): Fixture {
  const f = JSON.parse(
    readFileSync(new URL(`../../../fixtures/${provider}/${name}.json`, import.meta.url), 'utf8'),
  );
  return { status: f.status, body: f.body };
}

export interface RecordedCall {
  url: string;
  headers: Record<string, string>;
}

/** Fake fetch: replies with the first route whose key is a substring of the URL. */
export function fakeFetch(routes: Record<string, Fixture | (() => Fixture)>) {
  const calls: RecordedCall[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, headers: { ...(init?.headers as Record<string, string>) } });
    for (const [k, v] of Object.entries(routes)) {
      if (u.includes(k)) {
        const r = typeof v === 'function' ? v() : v;
        return new Response(JSON.stringify(r.body), { status: r.status });
      }
    }
    return new Response(JSON.stringify({ message: 'no fixture' }), { status: 599 });
  }) as typeof fetch;
  return { fetch: fn, calls };
}
