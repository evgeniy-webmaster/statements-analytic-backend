import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { loadConfig, type AppConfig } from '../../config/env.js';

interface GraphQLResponse<TData> {
  readonly data?: TData | null;
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: { readonly code?: string };
  }>;
}

interface HealthQueryData {
  readonly health: {
    readonly status: string;
    readonly mongo: boolean;
    readonly uptime: number;
    readonly checkedAt: string;
  };
}

interface ViewerQueryData {
  readonly viewer: {
    readonly id: string;
    readonly roles: ReadonlyArray<string>;
  };
}

describe('health GraphQL module [integration]', () => {
  let app: FastifyInstance;
  let mongo: MongoMemoryServer;
  let keysDirectory: string;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();

    keysDirectory = await mkdtemp(join(tmpdir(), 'statement-analytic-keys-'));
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

    app = await buildApp({ config });
    await app.ready();
  }, 120_000);

  afterAll(async () => {
    await app.close();
    await mongo.stop();
    await rm(keysDirectory, { recursive: true, force: true });
  });

  it('returns the health status of the API and MongoDB', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/graphql',
      payload: { query: '{ health { status mongo uptime checkedAt } }' },
    });

    expect(response.statusCode).toBe(200);

    const body = response.json<GraphQLResponse<HealthQueryData>>();

    expect(body.errors).toBeUndefined();
    expect(body.data?.health).toMatchObject({ status: 'ok', mongo: true });
    expect(body.data?.health.uptime).toBeGreaterThanOrEqual(0);
  });

  it('rejects the viewer query without a token', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/graphql',
      payload: { query: '{ viewer { id roles } }' },
    });

    expect(response.statusCode).toBe(200);

    const body = response.json<GraphQLResponse<ViewerQueryData>>();

    expect(body.data).toBeNull();
    expect(body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
  });

  it('returns the viewer for a valid RS256 token', async () => {
    const token = app.jwt.sign({ sub: 'user-1', roles: ['admin'] });
    const response = await app.inject({
      method: 'POST',
      url: '/graphql',
      headers: { authorization: `Bearer ${token}` },
      payload: { query: '{ viewer { id roles } }' },
    });

    expect(response.statusCode).toBe(200);

    const body = response.json<GraphQLResponse<ViewerQueryData>>();

    expect(body.errors).toBeUndefined();
    expect(body.data?.viewer).toEqual({ id: 'user-1', roles: ['admin'] });
  });

  it('rejects an invalid token', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/graphql',
      headers: { authorization: 'Bearer not-a-jwt' },
      payload: { query: '{ viewer { id roles } }' },
    });

    expect(response.statusCode).toBe(401);
  });
});
