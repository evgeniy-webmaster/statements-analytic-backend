import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { createEmbeddingsClient, type EmbeddingsClient } from '../integrations/embeddings.js';

declare module 'fastify' {
  interface FastifyInstance {
    embeddings: EmbeddingsClient;
  }
}

const embeddingsPlugin: FastifyPluginCallback = (app, _options, done) => {
  app.decorate(
    'embeddings',
    createEmbeddingsClient({
      gatewayUrl: app.config.llm.gatewayUrl,
      apiKey: app.config.llm.apiKey,
      model: app.config.embeddings.model,
      dimension: app.config.embeddings.dimension,
    }),
  );
  done();
};

export default fp(embeddingsPlugin, { name: 'embeddings', dependencies: ['config'] });
