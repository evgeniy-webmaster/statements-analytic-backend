import type { FastifyBaseLogger } from 'fastify';
import { AckPolicy, type ConsumerMessages, type JetStreamClient, type JsMsg } from 'nats';
import {
  STATEMENTS_EXTRACT_RESULTS_DURABLE,
  STATEMENTS_EXTRACT_RESULTS_SUBJECT,
  STATEMENTS_EXTRACT_STREAM,
} from './contract.js';
import type { ProcessingResultHandler } from './result-handler.js';
import { extractResultSchema, type ExtractResult } from './validation.js';

export interface ProcessingConsumerDependencies {
  readonly jetstream: JetStreamClient;
  readonly handler: ProcessingResultHandler;
  readonly logger: FastifyBaseLogger;
}

export interface ProcessingConsumer {
  readonly stop: () => Promise<void>;
}

const decoder = new TextDecoder();

async function ensureConsumer(jetstream: JetStreamClient): Promise<void> {
  const manager = await jetstream.jetstreamManager();

  try {
    await manager.consumers.info(STATEMENTS_EXTRACT_STREAM, STATEMENTS_EXTRACT_RESULTS_DURABLE);
    return;
  } catch {
    // Консьюмер ещё не создан — создаём его ниже.
  }

  try {
    await manager.consumers.add(STATEMENTS_EXTRACT_STREAM, {
      durable_name: STATEMENTS_EXTRACT_RESULTS_DURABLE,
      ack_policy: AckPolicy.Explicit,
      filter_subject: STATEMENTS_EXTRACT_RESULTS_SUBJECT,
    });
  } catch (error) {
    try {
      await manager.consumers.info(STATEMENTS_EXTRACT_STREAM, STATEMENTS_EXTRACT_RESULTS_DURABLE);
    } catch {
      throw error;
    }
  }
}

export async function startProcessingConsumer(
  dependencies: ProcessingConsumerDependencies,
): Promise<ProcessingConsumer> {
  await ensureConsumer(dependencies.jetstream);

  const consumer = await dependencies.jetstream.consumers.get(
    STATEMENTS_EXTRACT_STREAM,
    STATEMENTS_EXTRACT_RESULTS_DURABLE,
  );
  const messages: ConsumerMessages = await consumer.consume();

  const chains = new Map<string, Promise<void>>();
  let stopped = false;

  function schedule(sourceId: string, message: JsMsg, result: ExtractResult): void {
    const previous = chains.get(sourceId) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(async () => {
        try {
          await dependencies.handler.handle(result);
          message.ack();
        } catch (error) {
          dependencies.logger.error(
            { err: error, sourceId },
            'Failed to process statements extraction result',
          );
        }
      })
      .finally(() => {
        if (chains.get(sourceId) === current) {
          chains.delete(sourceId);
        }
      });

    chains.set(sourceId, current);
  }

  function decode(raw: Uint8Array): unknown {
    const text = decoder.decode(raw);

    return JSON.parse(text) as unknown;
  }

  function handleMessage(message: JsMsg): void {
    let parsed: ExtractResult;

    try {
      const validated = extractResultSchema.safeParse(decode(message.data));

      if (!validated.success) {
        dependencies.logger.warn(
          { issues: validated.error.issues },
          'Discarding invalid statements extraction result',
        );
        message.term();
        return;
      }

      parsed = validated.data;
    } catch {
      dependencies.logger.warn('Discarding unreadable statements extraction result');
      message.term();
      return;
    }

    schedule(parsed.sourceId, message, parsed);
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
    dependencies.logger.error(
      { err: error },
      'Statements extraction consumer stopped unexpectedly',
    );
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
