import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';

interface SourceIdData {
  readonly createSource: {
    readonly id: string;
  };
}

interface StatementData {
  readonly id: string;
  readonly sourceId: string;
  readonly source: {
    readonly id: string;
    readonly title: string;
  };
  readonly text: string;
  readonly subtext: string | null;
  readonly sourceSegments: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface StatementPageData {
  readonly statements: {
    readonly items: ReadonlyArray<StatementData>;
    readonly total: number;
    readonly limit: number;
    readonly offset: number;
  };
}

interface SourceStatementsData {
  readonly source: {
    readonly id: string;
    readonly statements: {
      readonly items: ReadonlyArray<{
        readonly id: string;
        readonly text: string;
      }>;
      readonly total: number;
      readonly limit: number;
      readonly offset: number;
    };
  } | null;
}

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($input: CreateSourceInput!) {
    createSource(input: $input) {
      id
    }
  }
`;

const STATEMENTS_QUERY = `
  query Statements($sourceId: ID!, $limit: Int, $offset: Int) {
    statements(sourceId: $sourceId, limit: $limit, offset: $offset) {
      items {
        id
        sourceId
        source {
          id
          title
        }
        text
        subtext
        sourceSegments
        createdAt
        updatedAt
      }
      total
      limit
      offset
    }
  }
`;

const SOURCE_STATEMENTS_QUERY = `
  query SourceStatements($id: ID!, $limit: Int, $offset: Int) {
    source(id: $id) {
      id
      statements(limit: $limit, offset: $offset) {
        items {
          id
          text
        }
        total
        limit
        offset
      }
    }
  }
`;

describe('statements GraphQL module [integration]', () => {
  let testApp: TestApp;
  let userToken: string;
  let otherUserToken: string;
  let adminToken: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    userToken = testApp.token('user-1', ['user']);
    otherUserToken = testApp.token('user-2', ['user']);
    adminToken = testApp.token('admin-1', ['admin']);
  }, 120_000);

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    const db = testApp.app.mongo.db;

    await Promise.all([
      db.collection('sources').deleteMany({}),
      db.collection('statements').deleteMany({}),
    ]);
  });

  async function createSource(): Promise<string> {
    const response = await testApp.graphql<SourceIdData>(
      CREATE_SOURCE_MUTATION,
      { input: { title: 'Источник', type: 'TEXT', text: 'Текст источника' } },
      userToken,
    );

    const source = response.data?.createSource;

    if (source === undefined) {
      throw new Error('Source was not created');
    }

    return source.id;
  }

  async function seedStatements(sourceId: string): Promise<void> {
    const collection = testApp.app.mongo.db.collection('statements');

    await collection.insertMany([
      {
        _id: new ObjectId(),
        sourceId: new ObjectId(sourceId),
        text: 'Первый тезис',
        subtext: null,
        sourceSegments: ['Цитата 1'],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        _id: new ObjectId(),
        sourceId: new ObjectId(sourceId),
        text: 'Второй тезис',
        subtext: 'Сарказм',
        sourceSegments: ['Цитата 2', 'Цитата 3'],
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
      },
      {
        _id: new ObjectId(),
        sourceId: new ObjectId(sourceId),
        text: 'Третий тезис',
        subtext: null,
        sourceSegments: [],
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        updatedAt: new Date('2026-01-03T00:00:00.000Z'),
      },
    ]);
  }

  it('returns statements of an accessible source with pagination', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<StatementPageData>(
      STATEMENTS_QUERY,
      { sourceId, limit: 2, offset: 1 },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.statements.total).toBe(3);
    expect(response.data?.statements.limit).toBe(2);
    expect(response.data?.statements.offset).toBe(1);
    expect(response.data?.statements.items.map((item) => item.text)).toEqual([
      'Второй тезис',
      'Третий тезис',
    ]);
    expect(response.data?.statements.items[0]?.sourceSegments).toEqual(['Цитата 2', 'Цитата 3']);
    expect(response.data?.statements.items[0]?.subtext).toBe('Сарказм');
    expect(response.data?.statements.items[0]?.source).toMatchObject({
      id: sourceId,
      title: 'Источник',
    });
  });

  it('returns the full statements list through the source relation without a limit', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: sourceId },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source?.id).toBe(sourceId);
    expect(response.data?.source?.statements.total).toBe(3);
    expect(response.data?.source?.statements.limit).toBe(3);
    expect(response.data?.source?.statements.offset).toBe(0);
    expect(response.data?.source?.statements.items.map((item) => item.text)).toEqual([
      'Первый тезис',
      'Второй тезис',
      'Третий тезис',
    ]);
  });

  it('paginates statements through the source relation when a limit is provided', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: sourceId, limit: 2, offset: 1 },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source?.statements.total).toBe(3);
    expect(response.data?.source?.statements.limit).toBe(2);
    expect(response.data?.source?.statements.offset).toBe(1);
    expect(response.data?.source?.statements.items.map((item) => item.text)).toEqual([
      'Второй тезис',
      'Третий тезис',
    ]);
  });

  it('hides statements of a foreign source from a user', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<StatementPageData>(
      STATEMENTS_QUERY,
      { sourceId },
      otherUserToken,
    );

    expect(response.data).toBeNull();
    expect(response.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('allows an admin to read statements of any source', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<StatementPageData>(
      STATEMENTS_QUERY,
      { sourceId },
      adminToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.statements.total).toBe(3);
  });

  it('returns VALIDATION_ERROR for an invalid source id', async () => {
    const response = await testApp.graphql<StatementPageData>(
      STATEMENTS_QUERY,
      { sourceId: 'invalid' },
      userToken,
    );

    expect(response.data).toBeNull();
    expect(response.errors?.[0]?.extensions?.code).toBe('VALIDATION_ERROR');
  });

  it('returns an empty page for a source without statements', async () => {
    const sourceId = await createSource();

    const response = await testApp.graphql<StatementPageData>(
      STATEMENTS_QUERY,
      { sourceId },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.statements).toMatchObject({ items: [], total: 0, limit: 20, offset: 0 });
  });
});
