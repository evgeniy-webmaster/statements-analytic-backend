import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { createStatementsVectorStore } from '../integrations/vector-store.js';
import { startProcessingConsumer } from '../modules/processing/consumer.js';
import { createProcessingResultHandler } from '../modules/processing/result-handler.js';

const processingPlugin: FastifyPluginAsync = async (app) => {
  const vectorStore = createStatementsVectorStore(app.qdrant.client, app.qdrant.collection);
  const handler = createProcessingResultHandler({
    db: app.mongo.db,
    embeddings: app.embeddings,
    vectorStore,
  });
  const consumer = await startProcessingConsumer({
    jetstream: app.nats.jetstream,
    handler,
    logger: app.log,
  });

  app.addHook('onClose', async () => {
    await consumer.stop();
  });

  app.log.info('Statements extraction result consumer started');
};

export default fp(processingPlugin, {
  name: 'processing',
  dependencies: ['config', 'mongodb', 'qdrant', 'embeddings', 'nats'],
});
