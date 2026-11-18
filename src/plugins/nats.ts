import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { connect, type JetStreamClient, type NatsConnection } from 'nats';
import { parseNatsUrl } from '../integrations/nats-url.js';
import {
  STATEMENTS_EXTRACT_RESULTS_SUBJECT,
  STATEMENTS_EXTRACT_STREAM,
  STATEMENTS_EXTRACT_TASKS_SUBJECT,
} from '../modules/processing/contract.js';

export interface NatsDecorator {
  readonly connection: NatsConnection;
  readonly jetstream: JetStreamClient;
}

declare module 'fastify' {
  interface FastifyInstance {
    nats: NatsDecorator;
  }
}

async function ensureStream(connection: NatsConnection): Promise<void> {
  const manager = await connection.jetstreamManager();

  try {
    await manager.streams.info(STATEMENTS_EXTRACT_STREAM);
    return;
  } catch {
    // Поток ещё не создан — создаём его ниже.
  }

  try {
    await manager.streams.add({
      name: STATEMENTS_EXTRACT_STREAM,
      subjects: [STATEMENTS_EXTRACT_TASKS_SUBJECT, STATEMENTS_EXTRACT_RESULTS_SUBJECT],
    });
  } catch (error) {
    // Поток мог быть создан параллельно другим процессом.
    try {
      await manager.streams.info(STATEMENTS_EXTRACT_STREAM);
    } catch {
      throw error;
    }
  }
}

const natsPlugin: FastifyPluginAsync = async (app) => {
  const target = parseNatsUrl(app.config.nats.url);
  const connection = await connect({
    servers: target.servers,
    user: target.user,
    pass: target.pass,
    name: 'statement-analytic-backend',
  });

  await ensureStream(connection);

  app.decorate('nats', { connection, jetstream: connection.jetstream() });
  app.addHook('onClose', async () => {
    if (connection.isClosed()) {
      return;
    }

    await connection.drain();
  });

  app.log.info('NATS JetStream connection established');
};

export default fp(natsPlugin, { name: 'nats', dependencies: ['config'] });
