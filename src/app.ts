import { createRequire } from 'node:module';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ValidationRule } from 'graphql';
import type * as ComplexityModule from 'graphql-query-complexity';
import mercurius from 'mercurius';
import { loadConfig, type AppConfig } from './config/env.js';
import type { GraphQLContext } from './graphql/context.js';
import { resolvers, schema } from './graphql/index.js';
import { createDepthLimitRule, skipIntrospection } from './graphql/limits.js';
import { serializeError } from './logging/serialize-error.js';
import configPlugin from './plugins/config.js';
import embeddingsPlugin from './plugins/embeddings.js';
import indexesPlugin from './plugins/indexes.js';
import jwtPlugin from './plugins/jwt.js';
import mongodbPlugin from './plugins/mongodb.js';
import natsPlugin from './plugins/nats.js';
import processingPlugin from './plugins/processing.js';
import qdrantPlugin from './plugins/qdrant.js';
import securityPlugin from './plugins/security.js';

const BODY_LIMIT_BYTES = 1_048_576;

const require = createRequire(import.meta.url);
const { NoSchemaIntrospectionCustomRule } = require('graphql') as {
  NoSchemaIntrospectionCustomRule: ValidationRule;
};
const complexity = require('graphql-query-complexity') as typeof ComplexityModule;

export interface BuildAppOptions {
  readonly config?: AppConfig;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();

  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES,
    logger: {
      level: config.log.level,
      serializers: {
        err: serializeError,
      },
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
      ...(config.nodeEnv === 'development'
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'SYS:standard',
                ignore: 'pid,hostname',
              },
            },
          }
        : {}),
    },
  });

  await app.register(configPlugin, { config });
  await app.register(securityPlugin);
  await app.register(mongodbPlugin);
  await app.register(indexesPlugin);
  await app.register(jwtPlugin);
  await app.register(embeddingsPlugin);
  await app.register(qdrantPlugin);
  await app.register(natsPlugin);
  await app.register(processingPlugin);

  await app.register(mercurius, {
    schema,
    resolvers,
    path: '/graphql',
    cache: false,
    allowBatchedQueries: true,
    graphiql: !config.isProduction,
    validationRules: ({ variables }) => [
      ...(config.isProduction ? [NoSchemaIntrospectionCustomRule] : []),
      createDepthLimitRule(config.graphql.queryDepthLimit),
      skipIntrospection(
        complexity.createComplexityRule({
          maximumComplexity: config.graphql.queryComplexityLimit,
          variables: variables ?? {},
          estimators: [complexity.simpleEstimator({ defaultComplexity: 1 })],
        }),
      ),
    ],
    context: (request): GraphQLContext => ({
      app,
      user: request.user ?? null,
    }),
  });

  return app;
}
