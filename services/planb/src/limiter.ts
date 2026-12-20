/**
 * irctc.dev allows 10 live-bucket calls (availability, fare, board, chart) per minute. A sliding window of `max` calls:
 * the first `max` go out at once, later ones wait until the oldest leaves the window, and a call that would have to
 * wait past the deadline is refused (the caller records a warning instead of blocking the alert).
 */
export class WindowLimiter {
  private stamps: number[] = [];
  constructor(
    private max: number,
    private windowMs: number,
    private deadlineAt: number,
    private now: () => number = Date.now,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Gives a later pass its own budget: calls that would wait past `now + budgetMs` are refused. Window stamps are kept, so the rate limit still holds. */
  extendBudget(budgetMs: number): void {
    this.deadlineAt = this.now() + budgetMs;
  }

  async acquire(): Promise<boolean> {
    for (;;) {
      const t = this.now();
      this.stamps = this.stamps.filter((s) => t - s < this.windowMs);
      if (this.stamps.length < this.max) {
        this.stamps.push(t);
        return true;
      }
      const wait = this.stamps[0]! + this.windowMs - t;
      if (t + wait > this.deadlineAt) return false;
      await this.sleep(wait);
    }
  }
}
