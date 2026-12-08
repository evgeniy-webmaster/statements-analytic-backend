import type { JetStreamClient } from 'nats';
import { pairSearchTaskMessageId, PAIRS_SEARCH_TASKS_SUBJECT } from '../processing/contract.js';
import type { PairSearchTaskMessage } from './validation.js';

export interface PairSearchQueue {
  readonly enqueue: (task: PairSearchTaskMessage) => Promise<void>;
}

export function createNatsPairSearchQueue(jetstream: JetStreamClient): PairSearchQueue {
  return {
    async enqueue(task: PairSearchTaskMessage): Promise<void> {
      await jetstream.publish(PAIRS_SEARCH_TASKS_SUBJECT, JSON.stringify(task), {
        msgID: pairSearchTaskMessageId(task.taskId),
      });
    },
  };
}
