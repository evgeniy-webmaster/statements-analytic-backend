import type { JetStreamClient } from 'nats';
import { extractTaskMessageId, STATEMENTS_EXTRACT_TASKS_SUBJECT } from '../processing/contract.js';

export interface SourceProcessingJob {
  readonly sourceId: string;
  readonly text: string;
  readonly updatedAt: string;
}

export interface ProcessingQueue {
  readonly enqueue: (job: SourceProcessingJob) => Promise<void>;
}

export function createNatsProcessingQueue(jetstream: JetStreamClient): ProcessingQueue {
  return {
    async enqueue(job: SourceProcessingJob): Promise<void> {
      const ack = await jetstream.publish(STATEMENTS_EXTRACT_TASKS_SUBJECT, JSON.stringify(job), {
        msgID: extractTaskMessageId(job.sourceId, job.updatedAt),
      });

      if (!Number.isInteger(ack.seq) || ack.seq <= 0) {
        throw new Error('JetStream did not acknowledge statements extraction task publication');
      }
    },
  };
}
