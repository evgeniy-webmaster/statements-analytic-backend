import { z } from 'zod';

const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

const optionalNonEmptyStringSchema = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim() ?? '';

    return trimmed.length === 0 ? undefined : trimmed;
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  MONGO_URL: z.string().min(1).default('mongodb://mongo:27017/statement_analytic'),
  NATS_URL: z.string().min(1).default('nats://app:app@nats:4222'),
  QDRANT_URL: z.string().min(1).default('http://qdrant:6333'),
  QDRANT_COLLECTION: z.string().min(1).default('statements'),
  OPENAI_API_URL: optionalNonEmptyStringSchema,
  OPENAI_API_KEY: optionalNonEmptyStringSchema,
  OPENAI_API_EMBEDDINGS_MODEL: z.string().min(1).default('text-embedding-3-small'),
  OPENAI_API_EMBEDDINGS_DIMENSION: z.coerce.number().int().min(1).default(1_536),
  JWT_PRIVATE_KEY_PATH: z.string().min(1).default('./keys/jwt-private.pem'),
  JWT_PUBLIC_KEY_PATH: z.string().min(1).default('./keys/jwt-public.pem'),
  JWT_ISSUER: z.string().min(1).optional(),
  JWT_AUDIENCE: z.string().min(1).optional(),
  LOG_LEVEL: logLevelSchema.default('info'),
  GRAPHQL_QUERY_DEPTH_LIMIT: z.coerce.number().int().min(1).default(10),
  GRAPHQL_QUERY_COMPLEXITY_LIMIT: z.coerce.number().int().min(1).default(1_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
  RATE_LIMIT_WINDOW: z.string().min(1).default('1 minute'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  ANALYSIS_TOKENS_PER_WORD: z.coerce.number().positive().default(2),
  ANALYSIS_PROMPT_TOKENS_PER_STATEMENT: z.coerce.number().int().nonnegative().default(700),
  ANALYSIS_OUTPUT_TOKENS_PER_STATEMENT: z.coerce.number().int().nonnegative().default(600),
});

export type LogLevel = z.infer<typeof logLevelSchema>;

export interface AppConfig {
  readonly nodeEnv: z.infer<typeof envSchema>['NODE_ENV'];
  readonly isProduction: boolean;
  readonly host: string;
  readonly port: number;
  readonly mongo: {
    readonly url: string;
  };
  readonly nats: {
    readonly url: string;
  };
  readonly qdrant: {
    readonly url: string;
    readonly collection: string;
  };
  readonly llm: {
    readonly gatewayUrl: string | undefined;
    readonly apiKey: string | undefined;
  };
  readonly embeddings: {
    readonly model: string;
    readonly dimension: number;
  };
  readonly jwt: {
    readonly privateKeyPath: string;
    readonly publicKeyPath: string;
    readonly issuer: string | undefined;
    readonly audience: string | undefined;
    readonly algorithm: 'RS256';
  };
  readonly log: {
    readonly level: LogLevel;
  };
  readonly graphql: {
    readonly queryDepthLimit: number;
    readonly queryComplexityLimit: number;
  };
  readonly rateLimit: {
    readonly max: number;
    readonly timeWindow: string;
  };
  readonly cors: {
    readonly origins: readonly string[];
  };
  readonly analysis: {
    readonly tokensPerWord: number;
    readonly promptTokensPerStatement: number;
    readonly outputTokensPerStatement: number;
  };
}

/**
 * Валидирует переменные окружения и возвращает типизированную конфигурацию.
 *
 * `.strict()` здесь сознательно не используется: `process.env` содержит
 * системные переменные, не относящиеся к приложению. Все объекты, приходящие
 * из GraphQL/БД, валидируются отдельными strict-схемами.
 */
export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(environment);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const env = result.data;

  return {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    host: env.HOST,
    port: env.PORT,
    mongo: { url: env.MONGO_URL },
    nats: { url: env.NATS_URL },
    qdrant: { url: env.QDRANT_URL, collection: env.QDRANT_COLLECTION },
    llm: { gatewayUrl: env.OPENAI_API_URL, apiKey: env.OPENAI_API_KEY },
    embeddings: {
      model: env.OPENAI_API_EMBEDDINGS_MODEL,
      dimension: env.OPENAI_API_EMBEDDINGS_DIMENSION,
    },
    jwt: {
      privateKeyPath: env.JWT_PRIVATE_KEY_PATH,
      publicKeyPath: env.JWT_PUBLIC_KEY_PATH,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      algorithm: 'RS256',
    },
    log: { level: env.LOG_LEVEL },
    graphql: {
      queryDepthLimit: env.GRAPHQL_QUERY_DEPTH_LIMIT,
      queryComplexityLimit: env.GRAPHQL_QUERY_COMPLEXITY_LIMIT,
    },
    rateLimit: { max: env.RATE_LIMIT_MAX, timeWindow: env.RATE_LIMIT_WINDOW },
    cors: {
      origins: env.CORS_ORIGIN.split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    },
    analysis: {
      tokensPerWord: env.ANALYSIS_TOKENS_PER_WORD,
      promptTokensPerStatement: env.ANALYSIS_PROMPT_TOKENS_PER_STATEMENT,
      outputTokensPerStatement: env.ANALYSIS_OUTPUT_TOKENS_PER_STATEMENT,
    },
  };
}
