import { QdrantClient } from '@qdrant/js-client-rest';
import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';

export interface QdrantDecorator {
  readonly client: QdrantClient;
  readonly collection: string;
  readonly dimension: number;
}

declare module 'fastify' {
  interface FastifyInstance {
    qdrant: QdrantDecorator;
  }
}

const qdrantPlugin: FastifyPluginAsync = async (app) => {
  const client = new QdrantClient({ url: app.config.qdrant.url });
  const collection = app.config.qdrant.collection;
  const dimension = app.config.embeddings.dimension;
  const existence = await client.collectionExists(collection);

  if (!existence.exists) {
    await client.createCollection(collection, {
      vectors: { size: dimension, distance: 'Cosine' },
    });
  }

  app.decorate('qdrant', { client, collection, dimension });
  app.log.info({ collection }, 'Qdrant collection ensured');
};

export default fp(qdrantPlugin, { name: 'qdrant', dependencies: ['config'] });
