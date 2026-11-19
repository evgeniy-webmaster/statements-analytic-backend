import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

const CORS_METHODS = 'GET,POST,OPTIONS';
const CORS_HEADERS = 'content-type,authorization';
const CORS_MAX_AGE_SECONDS = 86_400;

function applyCorsHeaders(
  request: FastifyRequest,
  reply: FastifyReply,
  origins: readonly string[],
): boolean {
  const origin = request.headers.origin;

  if (origin === undefined || !origins.includes(origin)) {
    return false;
  }

  reply.header('Access-Control-Allow-Origin', origin);
  reply.header('Access-Control-Allow-Credentials', 'true');
  reply.header('Vary', 'Origin');

  return true;
}

const securityPlugin: FastifyPluginAsync = async (app) => {
  app.addHook('onRequest', async (request, reply) => {
    const allowed = applyCorsHeaders(request, reply, app.config.cors.origins);

    if (request.method !== 'OPTIONS') {
      return;
    }

    if (allowed) {
      reply.header('Access-Control-Allow-Methods', CORS_METHODS);
      reply.header(
        'Access-Control-Allow-Headers',
        request.headers['access-control-request-headers'] ?? CORS_HEADERS,
      );
      reply.header('Access-Control-Max-Age', String(CORS_MAX_AGE_SECONDS));
    }

    await reply.code(204).send();
  });

  await app.register(helmet, {
    contentSecurityPolicy: app.config.isProduction ? undefined : false,
  });

  await app.register(rateLimit, {
    global: true,
    max: app.config.rateLimit.max,
    timeWindow: app.config.rateLimit.timeWindow,
  });
};

export default fp(securityPlugin, { name: 'security', dependencies: ['config'] });
