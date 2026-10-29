import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { ensureIndexes } from '../db/indexes.js';

const indexesPlugin: FastifyPluginAsync = async (app) => {
  await ensureIndexes(app.mongo.db);
  app.log.info('MongoDB indexes ensured');
};

export default fp(indexesPlugin, { name: 'indexes', dependencies: ['mongodb'] });
