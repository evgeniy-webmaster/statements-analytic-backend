import type { FastifyBaseLogger } from 'fastify';
import { AckPolicy, type ConsumerMessages, type JetStreamClient, type JsMsg } from 'nats';
import {
  PAIRS_SEARCH_RESULTS_DURABLE,
  PAIRS_SEARCH_RESULTS_SUBJECT,
  PAIRS_SEARCH_STREAM,
} from '../processing/contract.js';
import type { PairResultHandler } from './result-handler.js';
import { pairSearchResultMessageSchema, type PairSearchResultMessage } from './validation.js';

export interface PairResultConsumerDependencies {
  readonly jetstream: JetStreamClient;
  readonly handler: PairResultHandler;
  readonly logger: FastifyBaseLogger;
}

export interface PairResultConsumer {
  readonly stop: () => Promise<void>;
}

const decoder = new TextDecoder();

async function ensureConsumer(jetstream: JetStreamClient): Promise<void> {
  const manager = await jetstream.jetstreamManager();

  try {
    await manager.consumers.info(PAIRS_SEARCH_STREAM, PAIRS_SEARCH_RESULTS_DURABLE);
    return;
  } catch {
    // Консьюмер ещё не создан — создаём его ниже.
  }

  try {
    await manager.consumers.add(PAIRS_SEARCH_STREAM, {
      durable_name: PAIRS_SEARCH_RESULTS_DURABLE,
      ack_policy: AckPolicy.Explicit,
      filter_subject: PAIRS_SEARCH_RESULTS_SUBJECT,
    });
  } catch (error) {
    try {
      await manager.consumers.info(PAIRS_SEARCH_STREAM, PAIRS_SEARCH_RESULTS_DURABLE);
    } catch {
      throw error;
    }
  }
}

export async function startPairResultConsumer(
  dependencies: PairResultConsumerDependencies,
): Promise<PairResultConsumer> {
  await ensureConsumer(dependencies.jetstream);

  const consumer = await dependencies.jetstream.consumers.get(
    PAIRS_SEARCH_STREAM,
    PAIRS_SEARCH_RESULTS_DURABLE,
  );
  const messages: ConsumerMessages = await consumer.consume();

  const chains = new Map<string, Promise<void>>();
  let stopped = false;

  function schedule(taskId: string, message: JsMsg, result: PairSearchResultMessage): void {
    const previous = chains.get(taskId) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(async () => {
        try {
          await dependencies.handler.handle(result);
          message.ack();
        } catch (error) {
          dependencies.logger.error({ err: error, taskId }, 'Failed to process pair search result');
        }
      })
      .finally(() => {
        if (chains.get(taskId) === current) {
          chains.delete(taskId);
        }
      });

    chains.set(taskId, current);
  }

  function decode(raw: Uint8Array): unknown {
    return JSON.parse(decoder.decode(raw)) as unknown;
  }

  function handleMessage(message: JsMsg): void {
    let parsed: PairSearchResultMessage;

    try {
      const validated = pairSearchResultMessageSchema.safeParse(decode(message.data));

      if (!validated.success) {
        dependencies.logger.warn(
          { issues: validated.error.issues },
          'Discarding invalid pair search result',
        );
        message.term();
        return;
      }

      parsed = validated.data;
    } catch {
      dependencies.logger.warn('Discarding unreadable pair search result');
      message.term();
      return;
    }

    schedule(parsed.taskId, message, parsed);
  }

  async function run(): Promise<void> {
    for await (const message of messages) {
      if (stopped) {
        return;
      }

      handleMessage(message);
    }
  }

  const loop = run();
  loop.catch((error: unknown) => {
    dependencies.logger.error({ err: error }, 'Pair search consumer stopped unexpectedly');
  });

  return {
    async stop(): Promise<void> {
      stopped = true;
      await messages.close();
      await loop.catch(() => undefined);
      await Promise.all([...chains.values()]);
    },
  };
}
