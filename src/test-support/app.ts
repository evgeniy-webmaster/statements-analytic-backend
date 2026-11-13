import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { MongoClient } from 'mongodb';
import { buildApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config/env.js';

const DEFAULT_MONGO_TEST_URL = 'mongodb://mongo:27017/statement_analytic_test';
const MONGO_CONNECT_TIMEOUT_MS = 5_000;

export interface GraphQLResponse<TData> {
  readonly data?: TData | null;
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: { readonly code?: string };
  }>;
}

export interface TestApp {
  readonly app: FastifyInstance;
  readonly token: (sub: string, roles: readonly string[]) => string;
  readonly graphql: <TData>(
    query: string,
    variables?: Record<string, unknown>,
    token?: string,
  ) => Promise<GraphQLResponse<TData>>;
  readonly close: () => Promise<void>;
}

export function mongoTestUrl(): string {
  return process.env.MONGO_TEST_URL ?? DEFAULT_MONGO_TEST_URL;
}

function assertTestDatabase(databaseName: string): void {
  if (!databaseName.endsWith('_test')) {
    throw new Error(
      `Refusing to reset MongoDB database "${databaseName}": integration tests must use a *_test database`,
    );
  }
}

/**
 * Удаляет тестовую базу перед прогоном. Если dev-стек не запущен, тест падает
 * с явной ошибкой: пропуск тестов запрещён спецификацией среды.
 */
async function resetTestDatabase(url: string): Promise<void> {
  const client = new MongoClient(url, { serverSelectionTimeoutMS: MONGO_CONNECT_TIMEOUT_MS });
  let databaseName: string;

  try {
    await client.connect();
    databaseName = client.db().databaseName;
  } catch (error) {
    throw new Error(
      'Integration tests require the running dev stack: cannot connect to MongoDB (MONGO_TEST_URL)',
      { cause: error },
    );
  }

  try {
    assertTestDatabase(databaseName);
    await client.db().dropDatabase();
  } finally {
    await client.close();
  }
}

export async function createTestApp(): Promise<TestApp> {
  const mongoUrl = mongoTestUrl();
  await resetTestDatabase(mongoUrl);

  const keysDirectory = await mkdtemp(join(tmpdir(), 'statement-analytic-keys-'));
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const privateKeyPath = join(keysDirectory, 'jwt-private.pem');
  const publicKeyPath = join(keysDirectory, 'jwt-public.pem');

  await writeFile(privateKeyPath, privateKey);
  await writeFile(publicKeyPath, publicKey);

  const config: AppConfig = loadConfig({
    NODE_ENV: 'test',
    MONGO_URL: mongoUrl,
    JWT_PRIVATE_KEY_PATH: privateKeyPath,
    JWT_PUBLIC_KEY_PATH: publicKeyPath,
    LOG_LEVEL: 'silent',
  });

  const app = await buildApp({ config });
  await app.ready();

  return {
    app,
    token(sub: string, roles: readonly string[]): string {
      return app.jwt.sign({ sub, roles: [...roles] });
    },
    async graphql<TData>(
      query: string,
      variables?: Record<string, unknown>,
      token?: string,
    ): Promise<GraphQLResponse<TData>> {
      const response = await app.inject({
        method: 'POST',
        url: '/graphql',
        headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
        payload: variables === undefined ? { query } : { query, variables },
      });

      return response.json<GraphQLResponse<TData>>();
    },
    async close(): Promise<void> {
      await app.close();
      await rm(keysDirectory, { recursive: true, force: true });
    },
  };
}
