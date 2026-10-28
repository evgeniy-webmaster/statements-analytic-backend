import Fastify, { type FastifyInstance } from 'fastify';
import { NoSchemaIntrospectionCustomRule } from 'graphql';
import { createComplexityRule, simpleEstimator } from 'graphql-query-complexity';
import mercurius from 'mercurius';
import { loadConfig, type AppConfig } from './config/env.js';
import type { GraphQLContext } from './graphql/context.js';
import { resolvers, schema } from './graphql/index.js';
import configPlugin from './plugins/config.js';
import jwtPlugin from './plugins/jwt.js';
import mongodbPlugin from './plugins/mongodb.js';
import securityPlugin from './plugins/security.js';

const BODY_LIMIT_BYTES = 1_048_576;

export interface BuildAppOptions {
  readonly config?: AppConfig;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();

  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES,
    logger: {
      level: config.log.level,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          'req.body.password',
          'req.body.token',
          'password',
          'token',
          '*.password',
          '*.token',
        ],
        censor: '[REDACTED]',
      },
    },
  });

  await app.register(configPlugin, { config });
  await app.register(securityPlugin);
  await app.register(mongodbPlugin);
  await app.register(jwtPlugin);

  await app.register(mercurius, {
    schema,
    resolvers,
    path: '/graphql',
    graphiql: !config.isProduction,
    queryDepth: config.graphql.queryDepthLimit,
    validationRules: [
      ...(config.isProduction ? [NoSchemaIntrospectionCustomRule] : []),
      createComplexityRule({
        maximumComplexity: config.graphql.queryComplexityLimit,
        estimators: [simpleEstimator({ defaultComplexity: 1 })],
      }),
    ],
    context: (request): GraphQLContext => ({
      app,
      user: request.user ?? null,
    }),
  });

  return app;
}
