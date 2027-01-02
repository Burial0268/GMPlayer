import type { WasmReply, WorkerAnswer } from "../workers/protocol";

interface Call {
  resolve(reply: WasmReply): void;
  reject(err: Error): void;
}

/** Calls into a worker that answers each with its id (`workers/serve.ts`). */
export class WorkerCalls<Request extends { type: string }> {
  private lastId = 0;
  private readonly pending = new Map<number, Call>();

  constructor(
    private readonly worker: Worker,
    private readonly name: string,
  ) {
    worker.onmessage = ({ data }: MessageEvent<WorkerAnswer>) => this.settle(data);
    worker.onerror = (event) => this.rejectAll(event.message || `${name} worker error`);
    worker.onmessageerror = () => this.rejectAll(`${name} worker message error`);
  }

  call(request: Request): Promise<WasmReply> {
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...request });
    });
  }

  shutdown(): void {
    this.rejectAll(`${this.name} worker shut down`);
    this.worker.terminate();
  }

  private settle(answer: WorkerAnswer): void {
    const call = this.pending.get(answer.id);
    this.pending.delete(answer.id);
    if (answer.ok === true) call?.resolve(answer.reply ?? {});
    else call?.reject(new Error(answer.error));
  }

  private rejectAll(reason: string): void {
    const calls = [...this.pending.values()];
    this.pending.clear();
    for (const call of calls) call.reject(new Error(reason));
  }
}
