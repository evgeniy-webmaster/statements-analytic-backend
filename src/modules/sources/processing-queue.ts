import type { FastifyBaseLogger } from 'fastify';

export interface SourceProcessingJob {
  readonly sourceId: string;
}

export interface ProcessingQueue {
  readonly enqueue: (job: SourceProcessingJob) => Promise<void>;
}

export function createStubProcessingQueue(logger: FastifyBaseLogger): ProcessingQueue {
  return {
    enqueue(job: SourceProcessingJob): Promise<void> {
      logger.info({ sourceId: job.sourceId }, 'Source processing enqueued (stub)');
      return Promise.resolve();
    },
  };
}
