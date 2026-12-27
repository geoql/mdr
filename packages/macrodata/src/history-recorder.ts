/**
 * Decides when the daemon records memory history: once edits go quiet, and at
 * least once a minute while something keeps writing.
 */

const QUIET_MS = 5_000;
const MAX_WAIT_MS = 60_000;

export class HistoryRecorder {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private firstChange: number | undefined;
  private lastFailure: string | undefined;

  constructor(
    private take: (trigger: string) => string | undefined,
    private report: (message: string) => void,
  ) {}

  /** A memory file changed. */
  touch() {
    const now = Date.now();
    this.firstChange ??= now;
    clearTimeout(this.timer);
    const wait = Math.min(QUIET_MS, Math.max(0, this.firstChange + MAX_WAIT_MS - now));
    this.timer = setTimeout(() => this.record('files changed'), wait);
  }

  /** Record now. A repeated failure is reported once, not on every attempt. */
  record(trigger: string) {
    this.stop();
    const failure = this.take(trigger);
    if (failure && failure !== this.lastFailure) this.report(`Memory history: ${failure}`);
    this.lastFailure = failure;
  }

  stop() {
    clearTimeout(this.timer);
    this.firstChange = undefined;
  }
}
