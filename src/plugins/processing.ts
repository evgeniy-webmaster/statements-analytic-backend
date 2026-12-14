import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { createStatementsVectorStore } from '../integrations/vector-store.js';
import { createPairResultHandler } from '../modules/pairs/result-handler.js';
import { startPairResultConsumer } from '../modules/pairs/result-consumer.js';
import { startProcessingConsumer } from '../modules/processing/consumer.js';
import { createProcessingResultHandler } from '../modules/processing/result-handler.js';
import { createTaskEventsPublisher } from '../modules/tasks/events.js';

const processingPlugin: FastifyPluginAsync = async (app) => {
  const vectorStore = createStatementsVectorStore(app.qdrant.client, app.qdrant.collection);
  const taskEvents = createTaskEventsPublisher({
    db: app.mongo.db,
    pubsub: app.graphql.pubsub,
    logger: app.log,
  });
  const handler = createProcessingResultHandler({
    db: app.mongo.db,
    embeddings: app.embeddings,
    vectorStore,
    taskEvents,
  });
  const consumer = await startProcessingConsumer({
    jetstream: app.nats.jetstream,
    handler,
    logger: app.log,
  });
  const pairHandler = createPairResultHandler({ db: app.mongo.db, taskEvents });
  const pairConsumer = await startPairResultConsumer({
    jetstream: app.nats.jetstream,
    handler: pairHandler,
    logger: app.log,
  });

  app.addHook('onClose', async () => {
    await consumer.stop();
    await pairConsumer.stop();
  });

  app.log.info('Statements extraction and pair search result consumers started');
};

export default fp(processingPlugin, {
  name: 'processing',
  dependencies: ['config', 'mongodb', 'qdrant', 'embeddings', 'nats'],
});
