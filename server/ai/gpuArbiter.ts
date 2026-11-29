import { EventEmitter } from 'node:events';
import { config } from '../config.js';
import { unloadGpuNodeModel } from './ollamaClient.js';
import type { GpuNodeStatus } from '../types.js';

class GpuNodeArbiter extends EventEmitter {
  private status: GpuNodeStatus = 'idle';
  private queue: Promise<unknown> = Promise.resolve();

  getStatus(): GpuNodeStatus {
    return this.status;
  }

  private setStatus(next: GpuNodeStatus) {
    if (this.status !== next) {
      this.status = next;
      this.emit('status', next);
    }
  }

  runHeavyLlm<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      this.setStatus('llm_busy');
      try {
        return await fn();
      } finally {
        this.setStatus('idle');
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  runFluxJob<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      this.setStatus('flux_busy');
      try {
        if (config.visualAdapter !== 'mock') {
          await unloadGpuNodeModel();
        }
        return await fn();
      } finally {
        this.setStatus('idle');
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }
}

export const gpuArbiter = new GpuNodeArbiter();
