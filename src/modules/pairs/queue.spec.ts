import type { JetStreamClient } from 'nats';
import { describe, expect, it } from 'vitest';
import { PAIRS_SEARCH_TASKS_SUBJECT, pairSearchTaskMessageId } from '../processing/contract.js';
import { createNatsPairSearchQueue } from './queue.js';
import type { PairSearchTaskMessage } from './validation.js';

const task: PairSearchTaskMessage = {
  taskId: '507f1f77bcf86cd799439011',
  researchId: '507f1f77bcf86cd799439012',
  type: 'contradiction',
  sensitivity: 50,
  statements: [
    {
      statementId: '1f8f2c64-1c1c-4d4d-9f9f-111111111111',
      text: 'Исходный тезис',
      candidates: [
        {
          statementId: '2f8f2c64-1c1c-4d4d-9f9f-222222222222',
          text: 'Кандидат',
        },
      ],
    },
  ],
};

describe('createNatsPairSearchQueue', () => {
  it('publishes the task and waits for a PubAck', async () => {
    const calls: Array<{
      readonly subject: string;
      readonly payload?: unknown;
      readonly options?: unknown;
    }> = [];
    let settled = false;
    const jetstream = {
      async publish(
        subject: string,
        payload?: unknown,
        options?: unknown,
      ): Promise<{ readonly stream: string; readonly seq: number }> {
        calls.push({ subject, payload, options });
        await Promise.resolve();
        settled = true;

        return { stream: 'PAIRS_SEARCH', seq: 1 };
      },
    } as unknown as JetStreamClient;

    const queue = createNatsPairSearchQueue(jetstream);

    await queue.enqueue(task);

    expect(settled).toBe(true);
    expect(calls[0]?.subject).toBe(PAIRS_SEARCH_TASKS_SUBJECT);
    const payload = calls[0]?.payload;

    expect(typeof payload).toBe('string');
    expect(JSON.parse(typeof payload === 'string' ? payload : '')).toEqual(task);
    expect(calls[0]?.options).toEqual({
      msgID: pairSearchTaskMessageId(task.taskId),
    });
  });

  it('rejects when publish fails', async () => {
    const jetstream = {
      publish(): Promise<never> {
        return Promise.reject(new Error('No responders'));
      },
    } as unknown as JetStreamClient;

    const queue = createNatsPairSearchQueue(jetstream);

    await expect(queue.enqueue(task)).rejects.toThrow('No responders');
  });

  it('rejects when publish resolves without a PubAck', async () => {
    const jetstream = {
      publish(): Promise<undefined> {
        return Promise.resolve(undefined);
      },
    } as unknown as JetStreamClient;

    const queue = createNatsPairSearchQueue(jetstream);

    await expect(queue.enqueue(task)).rejects.toThrow('не подтверждена');
  });
});
