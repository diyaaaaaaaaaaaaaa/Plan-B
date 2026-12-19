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
  ) {
    super(`${provider} daily budget reached (${used}/${limit}${critical ? ', critical' : ''})`);
    this.name = 'QuotaExceededError';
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
