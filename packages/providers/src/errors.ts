export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(`${provider} ${status} ${code}: ${message}`);
    this.name = 'ProviderError';
  }
}

/** The provider has no endpoint for this method; the composite moves on to the next one. */
export class NotSupportedError extends Error {
  constructor(provider: string, method: string) {
    super(`${provider} does not support ${method}`);
    this.name = 'NotSupportedError';
  }
}

export class QuotaExceededError extends Error {
  constructor(
    readonly provider: string,
    readonly used: number,
    readonly limit: number,
    readonly critical: boolean,
    readonly period: 'daily' | 'monthly' = 'daily',
  ) {
    super(
      period === 'daily'
        ? `${provider} daily budget reached (${used}/${limit}${critical ? ', critical' : ''})`
        : `${provider} monthly allowance at its floor (${used} left, floor ${limit}${critical ? ', critical' : ''})`,
    );
    this.name = 'QuotaExceededError';
  }
}

/** Our shared per-window rate limit for a provider endpoint group is full; the call was not made. */
export class RateLimitedError extends Error {
  constructor(
    readonly provider: string,
    readonly bucket: string,
    readonly max: number,
    readonly windowSec: number,
  ) {
    super(`${provider} rate window full (${bucket}: ${max} per ${windowSec} s)`);
    this.name = 'RateLimitedError';
  }
}

export class AllProvidersFailedError extends Error {
  constructor(
    method: string,
    readonly causes: unknown[],
  ) {
    super(
      `${method} failed on every provider: ${causes.map((c) => (c as Error).message).join(' | ')}`,
    );
    this.name = 'AllProvidersFailedError';
  }
}
