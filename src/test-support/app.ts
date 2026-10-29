import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config/env.js';

export interface GraphQLResponse<TData> {
  readonly data?: TData | null;
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: { readonly code?: string };
  }>;
}

export interface TestApp {
  readonly app: FastifyInstance;
  readonly mongo: MongoMemoryServer;
  readonly token: (sub: string, roles: readonly string[]) => string;
  readonly graphql: <TData>(
    query: string,
    variables?: Record<string, unknown>,
    token?: string,
  ) => Promise<GraphQLResponse<TData>>;
  readonly close: () => Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  const mongo = await MongoMemoryServer.create();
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
    MONGO_URL: mongo.getUri(),
    JWT_PRIVATE_KEY_PATH: privateKeyPath,
    JWT_PUBLIC_KEY_PATH: publicKeyPath,
    LOG_LEVEL: 'silent',
  });

  const app = await buildApp({ config });
  await app.ready();

  return {
    app,
    mongo,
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
      await mongo.stop();
      await rm(keysDirectory, { recursive: true, force: true });
    },
  };
}
