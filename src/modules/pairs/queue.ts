import type { JetStreamClient } from 'nats';
import { pairSearchTaskMessageId, PAIRS_SEARCH_TASKS_SUBJECT } from '../processing/contract.js';
import type { PairSearchTaskMessage } from './validation.js';

export interface PairSearchQueue {
  readonly enqueue: (task: PairSearchTaskMessage) => Promise<void>;
}

function isPubAck(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'stream' in value &&
    typeof (value as { readonly stream?: unknown }).stream === 'string' &&
    (value as { readonly stream: string }).stream.length > 0
  );
}

export function createNatsPairSearchQueue(jetstream: JetStreamClient): PairSearchQueue {
  return {
    async enqueue(task: PairSearchTaskMessage): Promise<void> {
      const ack: unknown = await jetstream.publish(
        PAIRS_SEARCH_TASKS_SUBJECT,
        JSON.stringify(task),
        { msgID: pairSearchTaskMessageId(task.taskId) },
      );

      if (!isPubAck(ack)) {
        throw new Error('Публикация задачи поиска пар не подтверждена');
      }
    },
  };
}
