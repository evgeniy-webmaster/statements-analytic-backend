import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type GraphQLResponse, type TestApp } from '../../test-support/app.js';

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
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  }, 120_000);

  afterAll(async () => {
    await testApp.close();
  });

  it('returns the health status of the API and MongoDB', async () => {
    const response = await testApp.app.inject({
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
    const response = await testApp.app.inject({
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
    const token = testApp.token('user-1', ['admin']);
    const response = await testApp.app.inject({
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
    const response = await testApp.app.inject({
      method: 'POST',
      url: '/graphql',
      headers: { authorization: 'Bearer not-a-jwt' },
      payload: { query: '{ viewer { id roles } }' },
    });

    expect(response.statusCode).toBe(401);
  });
});
