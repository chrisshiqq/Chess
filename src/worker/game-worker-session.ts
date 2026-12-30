import type { SearchOptions, WorkerRequest, WorkerResponse } from '../engine/protocol.ts';

// Track work from postMessage, including the gap before SEARCH_STARTED.
// React may remove a search listener while the worker is still computing.
export class GameWorkerSession {
  private worker: Worker | null = null;
  private pending = 0;
  private failed = false;
  epoch = 0;

  get current() {
    return this.worker;
  }

  private onMessage = ({ data }: MessageEvent<WorkerResponse>) => {
    if (data.type === 'SEARCH_COMPLETE' || data.type === 'WARMUP_COMPLETE') {
      this.pending--;
    } else if (data.type === 'WORKER_ERROR' &&
        (data.requestType === 'SEARCH' || data.requestType === 'WARMUP' || data.requestType === 'RESET_GAME')) {
      this.failed = true;
    }
  };

  private onError = () => {
    this.failed = true;
  };

  attach(worker: Worker, warmup: boolean) {
    this.worker = worker;
    worker.addEventListener('message', this.onMessage);
    worker.addEventListener('error', this.onError);
    if (warmup) {
      worker.postMessage({ type: 'WARMUP' } satisfies WorkerRequest);
      this.pending++;
    }
  }

  search(payload: SearchOptions & { randomness?: number }) {
    if (!this.worker) return false;
    this.worker.postMessage({ type: 'SEARCH', payload } satisfies WorkerRequest);
    this.pending++;
    return true;
  }

  reset() {
    this.epoch++;
    // A synchronous search cannot receive RESET_GAME until it finishes.
    if (this.pending || this.failed) {
      this.dispose();
      return;
    }
    // FIFO guarantees this runs before the first search of the next game.
    this.worker?.postMessage({ type: 'RESET_GAME' } satisfies WorkerRequest);
  }

  dispose() {
    this.worker?.removeEventListener('message', this.onMessage);
    this.worker?.removeEventListener('error', this.onError);
    this.worker?.terminate();
    this.worker = null;
    this.pending = 0;
    this.failed = false;
  }
}
