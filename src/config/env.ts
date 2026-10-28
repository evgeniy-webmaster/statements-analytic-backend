import { z } from 'zod';

const logLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  MONGO_URL: z.string().min(1).default('mongodb://mongo:27017/statement_analytic'),
  JWT_PRIVATE_KEY_PATH: z.string().min(1).default('./keys/jwt-private.pem'),
  JWT_PUBLIC_KEY_PATH: z.string().min(1).default('./keys/jwt-public.pem'),
  JWT_ISSUER: z.string().min(1).optional(),
  JWT_AUDIENCE: z.string().min(1).optional(),
  LOG_LEVEL: logLevelSchema.default('info'),
  GRAPHQL_QUERY_DEPTH_LIMIT: z.coerce.number().int().min(1).default(10),
  GRAPHQL_QUERY_COMPLEXITY_LIMIT: z.coerce.number().int().min(1).default(1_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
  RATE_LIMIT_WINDOW: z.string().min(1).default('1 minute'),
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
  };
}
