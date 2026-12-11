import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { QdrantClient } from '@qdrant/js-client-rest';
import type { FastifyInstance } from 'fastify';
import { createClient, type Client } from 'graphql-ws';
import type { FormattedExecutionResult } from 'graphql';
import { MongoClient } from 'mongodb';
import { connect } from 'nats';
import WebSocket from 'ws';
import { buildApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config/env.js';
import { parseNatsUrl } from '../integrations/nats-url.js';
import {
  extractResultMessageId,
  pairSearchResultMessageId,
  PAIRS_SEARCH_RESULTS_SUBJECT,
  PAIRS_SEARCH_STREAM,
  STATEMENTS_EXTRACT_RESULTS_SUBJECT,
  STATEMENTS_EXTRACT_STREAM,
} from '../modules/processing/contract.js';
import type { PairSearchResultMessage } from '../modules/pairs/validation.js';
import type { ExtractResult } from '../modules/processing/validation.js';

const DEFAULT_MONGO_TEST_URL = 'mongodb://mongo:27017/statement_analytic_test';
const DEFAULT_NATS_TEST_URL = 'nats://test:test@nats:4222';
const DEFAULT_QDRANT_URL = 'http://qdrant:6333';
const DEFAULT_QDRANT_TEST_COLLECTION = 'statements_test';
const MONGO_CONNECT_TIMEOUT_MS = 5_000;
const SUBSCRIPTION_TIMEOUT_MS = 20_000;
const SUBSCRIPTION_READY_DELAY_MS = 100;

export interface GraphQLResponse<TData> {
  readonly data?: TData | null;
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: { readonly code?: string };
  }>;
}

export interface TestSubscription<TData> {
  readonly ready: () => Promise<void>;
  readonly next: (timeoutMs?: number) => Promise<FormattedExecutionResult<TData, unknown>>;
  readonly close: () => Promise<void>;
}

export interface TestApp {
  readonly app: FastifyInstance;
  readonly token: (sub: string, roles: readonly string[]) => string;
  readonly graphql: <TData>(
    query: string,
    variables?: Record<string, unknown>,
    token?: string,
  ) => Promise<GraphQLResponse<TData>>;
  readonly subscribe: <TData>(
    query: string,
    token: string,
    variables?: Record<string, unknown>,
  ) => Promise<TestSubscription<TData>>;
  readonly publishExtractResult: (result: ExtractResult) => Promise<void>;
  readonly publishPairResult: (result: PairSearchResultMessage) => Promise<void>;
  readonly close: () => Promise<void>;
}

export function mongoTestUrl(): string {
  return process.env.MONGO_TEST_URL ?? DEFAULT_MONGO_TEST_URL;
}

export function natsTestUrl(): string {
  return process.env.NATS_TEST_URL ?? DEFAULT_NATS_TEST_URL;
}

export function qdrantTestUrl(): string {
  return process.env.QDRANT_TEST_URL ?? process.env.QDRANT_URL ?? DEFAULT_QDRANT_URL;
}

export function qdrantTestCollection(): string {
  return process.env.QDRANT_TEST_COLLECTION ?? DEFAULT_QDRANT_TEST_COLLECTION;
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

async function resetTestCollection(): Promise<void> {
  const client = new QdrantClient({ url: qdrantTestUrl() });
  let existence: Awaited<ReturnType<QdrantClient['collectionExists']>>;

  try {
    existence = await client.collectionExists(qdrantTestCollection());
  } catch (error) {
    throw new Error(
      'Integration tests require the running dev stack: cannot connect to Qdrant (QDRANT_TEST_URL)',
      { cause: error },
    );
  }

  if (existence.exists) {
    await client.deleteCollection(qdrantTestCollection());
  }
}

async function resetTestStream(): Promise<void> {
  let connection: Awaited<ReturnType<typeof connect>>;

  const target = parseNatsUrl(natsTestUrl());

  try {
    connection = await connect({
      servers: target.servers,
      user: target.user,
      pass: target.pass,
      name: 'statement-analytic-tests',
    });
  } catch (error) {
    throw new Error(
      'Integration tests require the running dev stack: cannot connect to NATS (NATS_TEST_URL)',
      { cause: error },
    );
  }

  try {
    const manager = await connection.jetstreamManager();

    for (const stream of [STATEMENTS_EXTRACT_STREAM, PAIRS_SEARCH_STREAM]) {
      try {
        await manager.streams.delete(stream);
      } catch {
        // Потока ещё нет — это ожидаемое состояние перед прогоном.
      }
    }
  } finally {
    await connection.drain();
  }
}

export async function createTestApp(): Promise<TestApp> {
  const mongoUrl = mongoTestUrl();

  await Promise.all([resetTestDatabase(mongoUrl), resetTestCollection(), resetTestStream()]);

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
    NATS_URL: natsTestUrl(),
    QDRANT_URL: qdrantTestUrl(),
    QDRANT_COLLECTION: qdrantTestCollection(),
    OPENAI_API_URL: process.env.OPENAI_API_URL ?? '',
    OPENAI_API_KEY: process.env.OPENAI_API_KEY ?? '',
    OPENAI_API_EMBEDDINGS_MODEL:
      process.env.OPENAI_API_EMBEDDINGS_MODEL ?? 'text-embedding-3-small',
    OPENAI_API_EMBEDDINGS_DIMENSION: process.env.OPENAI_API_EMBEDDINGS_DIMENSION ?? '1536',
    JWT_PRIVATE_KEY_PATH: privateKeyPath,
    JWT_PUBLIC_KEY_PATH: publicKeyPath,
    LOG_LEVEL: 'silent',
  });

  const app = await buildApp({ config });
  await app.ready();

  const clients = new Set<Client>();
  let listenUrl: string | null = null;

  async function ensureListening(): Promise<string> {
    if (listenUrl !== null) {
      return listenUrl;
    }

    listenUrl = await app.listen({ host: '127.0.0.1', port: 0 });

    return listenUrl;
  }

  async function nextValue<TData>(
    iterator: AsyncIterableIterator<TData>,
    timeoutMs: number,
  ): Promise<TData> {
    let timer: NodeJS.Timeout | undefined;

    try {
      const result = await Promise.race([
        iterator.next(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Timed out waiting for a subscription event'));
          }, timeoutMs);
        }),
      ]);

      if (result.done === true) {
        throw new Error('Subscription completed before emitting a value');
      }

      return result.value;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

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
    async subscribe<TData>(
      query: string,
      token: string,
      variables?: Record<string, unknown>,
    ): Promise<TestSubscription<TData>> {
      const address = await ensureListening();
      const client = createClient({
        url: `${address.replace(/^http/, 'ws')}/graphql`,
        webSocketImpl: WebSocket,
        connectionParams: () => ({ Authorization: `Bearer ${token}` }),
        retryAttempts: 0,
        shouldRetry: () => false,
      });
      const connected = new Promise<void>((resolve) => {
        client.on('connected', () => {
          resolve();
        });
      });

      clients.add(client);

      const iterator = client.iterate<TData>({
        query,
        ...(variables === undefined ? {} : { variables }),
      });
      let closed = false;

      return {
        async ready(): Promise<void> {
          await connected;
          await delay(SUBSCRIPTION_READY_DELAY_MS);
        },
        async next(
          timeoutMs = SUBSCRIPTION_TIMEOUT_MS,
        ): Promise<FormattedExecutionResult<TData, unknown>> {
          return nextValue(iterator, timeoutMs);
        },
        async close(): Promise<void> {
          if (closed) {
            return;
          }

          closed = true;
          clients.delete(client);
          await client.dispose();
        },
      };
    },
    async publishExtractResult(result: ExtractResult): Promise<void> {
      await app.nats.jetstream.publish(STATEMENTS_EXTRACT_RESULTS_SUBJECT, JSON.stringify(result), {
        msgID: extractResultMessageId(result.sourceId, result.updatedAt),
      });
    },
    async publishPairResult(result: PairSearchResultMessage): Promise<void> {
      await app.nats.jetstream.publish(PAIRS_SEARCH_RESULTS_SUBJECT, JSON.stringify(result), {
        msgID: pairSearchResultMessageId(result.taskId, result.statementId),
      });
    },
    async close(): Promise<void> {
      for (const client of clients) {
        await Promise.resolve(client.dispose()).catch(() => undefined);
      }

      clients.clear();
      await app.close();
      await rm(keysDirectory, { recursive: true, force: true });
    },
  };
}
