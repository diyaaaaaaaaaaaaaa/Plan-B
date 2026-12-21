import { ProviderError } from './errors.js';
import type { QuotaGuard } from './quota.js';

export interface HttpOptions {
  fetch?: typeof fetch;
  now?: () => number;
  guard?: QuotaGuard;
  timeoutMs?: number;
}

export interface JsonResponse {
  status: number;
  body: unknown;
  headers: Headers;
}

/** GET JSON. Counts against the quota guard first; non-2xx and timeouts become ProviderError. */
export async function getJson(
  provider: 'irctcdev' | 'railradar',
  url: string,
  headers: Record<string, string>,
  opts: HttpOptions,
  critical = false,
): Promise<JsonResponse> {
  // The path (no host, no key) picks the shared rate window.
  const u = new URL(url);
  await opts.guard?.reserve(provider, critical, u.pathname + u.search);
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(url, {
      headers: { accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
  } catch (e) {
    const name = (e as Error).name;
    throw new ProviderError(
      provider,
      0,
      name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK',
      (e as Error).message,
    );
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = { _nonJson: text.slice(0, 200) };
  }
  // Best effort: a failed write must not fail the call that already succeeded at the provider.
  await opts.guard?.observe(provider, res.headers).catch(() => {});
  if (!res.ok) {
    const b = body as { code?: unknown; message?: unknown; error_name?: unknown };
    throw new ProviderError(
      provider,
      res.status,
      String(b.code ?? b.error_name ?? `HTTP_${res.status}`),
      String(b.message ?? text.slice(0, 120)),
    );
  }
  return { status: res.status, body, headers: res.headers };
}
