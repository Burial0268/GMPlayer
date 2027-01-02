const LOAD_TIMEOUT_MS = 10_000;
const IDS_PER_MS = 1000;
let requests = 0;

/** For a load or a seek; the events that answer it name it. */
export const newRequestId = (): number => {
  requests = (requests + 1) % IDS_PER_MS;
  return Date.now() * IDS_PER_MS + requests;
};

/** The one load a sound may have under way, which an event answers. */
export class PendingLoad {
  private waiting: {
    resolve: () => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
    requestId?: number;
  } | null = null;

  get isActive(): boolean {
    return this.waiting !== null;
  }

  begin(requestId?: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => this.reject(new Error(`Native audio load timeout after ${LOAD_TIMEOUT_MS}ms`)),
        LOAD_TIMEOUT_MS,
      );
      this.waiting = { resolve, reject, timeout, requestId };
    });
  }

  /** An event that names no request answers only a load that has no id, or none at all. */
  matches(requestId: number | null | undefined): boolean {
    return (requestId ?? undefined) === this.waiting?.requestId;
  }

  resolve(): void {
    this.drop()?.resolve();
  }

  reject(error: Error): void {
    this.drop()?.reject(error);
  }

  /** Forgets the load without an answer. */
  drop() {
    const { waiting } = this;
    clearTimeout(waiting?.timeout);
    this.waiting = null;
    return waiting;
  }
}

/** Those waiting for the backend's next status, each for as long as it cares to. */
export class StatusWaits {
  private readonly waiting = new Set<(answered: boolean) => void>();

  wait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (answered: boolean): void => {
        clearTimeout(timer);
        this.waiting.delete(done);
        resolve(answered);
      };
      const timer = setTimeout(() => done(false), ms);
      this.waiting.add(done);
    });
  }

  settle(answered: boolean): void {
    for (const done of this.waiting) done(answered);
  }
}
