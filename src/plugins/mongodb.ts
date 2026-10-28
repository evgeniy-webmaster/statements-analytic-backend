import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { MongoClient, type Db } from 'mongodb';

export interface MongoDecorator {
  readonly client: MongoClient;
  readonly db: Db;
}

declare module 'fastify' {
  interface FastifyInstance {
    mongo: MongoDecorator;
  }
}

const mongodbPlugin: FastifyPluginAsync = async (app) => {
  const client = new MongoClient(app.config.mongo.url, { serverSelectionTimeoutMS: 5_000 });

  await client.connect();
  const db = client.db();

  app.decorate('mongo', { client, db });
  app.addHook('onClose', async () => {
    await client.close();
  });

  app.log.info({ database: db.databaseName }, 'MongoDB connection established');
};

export default fp(mongodbPlugin, { name: 'mongodb', dependencies: ['config'] });
