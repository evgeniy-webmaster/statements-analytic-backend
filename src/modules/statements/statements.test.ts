import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';

interface SourceIdData {
  readonly createSource: {
    readonly id: string;
  };
}

interface AuthorData {
  readonly id: string;
  readonly firstname: string;
  readonly lastname: string;
  readonly middlename: string | null;
  readonly description: string | null;
}

interface StatementData {
  readonly id: string;
  readonly sourceId: string;
  readonly authorId: string | null;
  readonly author: AuthorData | null;
  readonly text: string;
  readonly subtext: string | null;
  readonly sourceSegments: ReadonlyArray<string>;
  readonly order: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface SourceStatementsData {
  readonly source: {
    readonly id: string;
    readonly statements: ReadonlyArray<StatementData>;
  } | null;
}

interface UpdateStatementData {
  readonly updateStatementText: StatementData;
}

interface SearchStatementsData {
  readonly searchStatements: ReadonlyArray<StatementData>;
}

interface StatementSeed {
  readonly _id: string;
  readonly sourceId: ObjectId;
  readonly researchId: ObjectId | null;
  readonly authorId: ObjectId | null;
  readonly text: string;
  readonly subtext: string | null;
  readonly sourceSegments: ReadonlyArray<string>;
  readonly order: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($title: String!, $type: SourceType!, $text: String!) {
    createSource(title: $title, type: $type, text: $text) {
      id
    }
  }
`;

const STATEMENT_FIELDS = `
  id
  sourceId
  authorId
  author {
    id
    firstname
    lastname
    middlename
    description
  }
  text
  subtext
  sourceSegments
  order
  createdAt
  updatedAt
`;

const SOURCE_STATEMENTS_QUERY = `
  query SourceStatements($id: ID!) {
    source(id: $id) {
      id
      statements {
        ${STATEMENT_FIELDS}
      }
    }
  }
`;

const UPDATE_STATEMENT_TEXT_MUTATION = `
  mutation UpdateStatementText($id: ID!, $text: String!) {
    updateStatementText(id: $id, text: $text) {
      ${STATEMENT_FIELDS}
    }
  }
`;

const SEARCH_STATEMENTS_QUERY = `
  query SearchStatements($query: String!, $sourceId: ID!, $limit: Int, $score: Float) {
    searchStatements(query: $query, sourceId: $sourceId, limit: $limit, score: $score) {
      ${STATEMENT_FIELDS}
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
      db.collection('authors').deleteMany({}),
    ]);
  });

  async function createSource(): Promise<string> {
    const response = await testApp.graphql<SourceIdData>(
      CREATE_SOURCE_MUTATION,
      { title: 'Источник', type: 'text', text: 'Текст источника' },
      userToken,
    );

    const source = response.data?.createSource;

    if (source === undefined) {
      throw new Error('Source was not created');
    }

    return source.id;
  }

  async function seedStatements(sourceId: string): Promise<{
    readonly first: StatementData;
    readonly second: StatementData;
    readonly third: StatementData;
  }> {
    const collection = testApp.app.mongo.db.collection<StatementSeed>('statements');
    const authors = testApp.app.mongo.db.collection('authors');
    const authorId = new ObjectId();

    await authors.insertOne({
      _id: authorId,
      firstname: 'Иван',
      lastname: 'Иванов',
      middlename: 'Иванович',
      description: 'Политик',
    });

    const firstId = randomUUID();
    const secondId = randomUUID();
    const thirdId = randomUUID();

    await collection.insertMany([
      {
        _id: firstId,
        sourceId: new ObjectId(sourceId),
        researchId: null,
        authorId: null,
        text: 'Первый тезис',
        subtext: null,
        sourceSegments: ['Цитата 1'],
        order: 30,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        _id: secondId,
        sourceId: new ObjectId(sourceId),
        researchId: null,
        authorId,
        text: 'Второй тезис',
        subtext: 'Сарказм',
        sourceSegments: ['Цитата 2', 'Цитата 3'],
        order: 10,
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
      },
      {
        _id: thirdId,
        sourceId: new ObjectId(sourceId),
        researchId: null,
        authorId: null,
        text: 'Третий тезис',
        subtext: null,
        sourceSegments: [],
        order: 20,
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        updatedAt: new Date('2026-01-03T00:00:00.000Z'),
      },
    ]);

    return {
      first: {
        id: firstId,
        sourceId,
        authorId: null,
        author: null,
        text: 'Первый тезис',
        subtext: null,
        sourceSegments: ['Цитата 1'],
        order: 30,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      second: {
        id: secondId,
        sourceId,
        authorId: authorId.toHexString(),
        author: {
          id: authorId.toHexString(),
          firstname: 'Иван',
          lastname: 'Иванов',
          middlename: 'Иванович',
          description: 'Политик',
        },
        text: 'Второй тезис',
        subtext: 'Сарказм',
        sourceSegments: ['Цитата 2', 'Цитата 3'],
        order: 10,
        createdAt: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
      third: {
        id: thirdId,
        sourceId,
        authorId: null,
        author: null,
        text: 'Третий тезис',
        subtext: null,
        sourceSegments: [],
        order: 20,
        createdAt: '2026-01-03T00:00:00.000Z',
        updatedAt: '2026-01-03T00:00:00.000Z',
      },
    };
  }

  async function indexTestStatement(id: string, text: string, sourceId: string): Promise<void> {
    const vector = await testApp.app.embeddings.embed(text);

    await testApp.app.qdrant.client.upsert(testApp.app.qdrant.collection, {
      wait: true,
      points: [
        {
          id,
          vector,
          payload: { sourceId, researchId: null, authorId: null },
        },
      ],
    });
  }

  it('returns statements of an accessible source sorted by order with nested author', async () => {
    const sourceId = await createSource();
    const seeded = await seedStatements(sourceId);

    const response = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: sourceId },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source?.statements.map((statement) => statement.id)).toEqual([
      seeded.second.id,
      seeded.third.id,
      seeded.first.id,
    ]);
    expect(response.data?.source?.statements[0]).toMatchObject(seeded.second);
    expect(response.data?.source?.statements[1]).toMatchObject(seeded.third);
    expect(response.data?.source?.statements[2]).toMatchObject(seeded.first);
  });

  it('returns an empty list for a source without statements', async () => {
    const sourceId = await createSource();

    const response = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: sourceId },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source?.statements).toEqual([]);
  });

  it('hides statements of a foreign source from a user', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: sourceId },
      otherUserToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source).toBeNull();
  });

  it('allows an admin to read statements of any source', async () => {
    const sourceId = await createSource();
    await seedStatements(sourceId);

    const response = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: sourceId },
      adminToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source?.statements).toHaveLength(3);
  });

  it('updates statement text, updatedAt and the Qdrant vector', async () => {
    const sourceId = await createSource();
    const seeded = await seedStatements(sourceId);

    await indexTestStatement(seeded.second.id, seeded.second.text, sourceId);
    const oldVector = await testApp.app.qdrant.client.retrieve(testApp.app.qdrant.collection, {
      ids: [seeded.second.id],
      with_payload: false,
      with_vector: true,
    });
    const response = await testApp.graphql<UpdateStatementData>(
      UPDATE_STATEMENT_TEXT_MUTATION,
      { id: seeded.second.id, text: 'Новый текст тезиса' },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.updateStatementText).toMatchObject({
      id: seeded.second.id,
      text: 'Новый текст тезиса',
      order: seeded.second.order,
      authorId: seeded.second.authorId,
      author: seeded.second.author,
    });
    expect(response.data?.updateStatementText.updatedAt).not.toBe(seeded.second.updatedAt);
    expect(new Date(response.data?.updateStatementText.updatedAt ?? 0).getTime()).toBeGreaterThan(
      new Date(seeded.second.updatedAt).getTime(),
    );

    const points = await testApp.app.qdrant.client.retrieve(testApp.app.qdrant.collection, {
      ids: [seeded.second.id],
      with_payload: true,
      with_vector: true,
    });
    const point = points[0] as
      | {
          readonly vector?: unknown;
          readonly payload?: Record<string, unknown> | null;
        }
      | undefined;

    const oldPoint = oldVector[0] as { readonly vector?: unknown } | undefined;

    expect(point?.vector).toBeDefined();
    expect(point?.vector).not.toEqual(oldPoint?.vector);
    expect(point?.payload).toMatchObject({
      sourceId,
      researchId: null,
      authorId: seeded.second.authorId,
    });
  });

  it('keeps statement text and vector when recomputing the embedding fails', async () => {
    const sourceId = await createSource();
    const seeded = await seedStatements(sourceId);

    await indexTestStatement(seeded.second.id, seeded.second.text, sourceId);
    const before = await testApp.app.qdrant.client.retrieve(testApp.app.qdrant.collection, {
      ids: [seeded.second.id],
      with_payload: false,
      with_vector: true,
    });
    const embedSpy = vi
      .spyOn(testApp.app.embeddings, 'embed')
      .mockRejectedValueOnce(new Error('Embeddings are unavailable'));

    try {
      const response = await testApp.graphql<UpdateStatementData>(
        UPDATE_STATEMENT_TEXT_MUTATION,
        { id: seeded.second.id, text: 'Текст, который не обновится' },
        userToken,
      );

      expect(response.data?.updateStatementText).toBeNull();
      expect(response.errors?.[0]?.message).toContain('Embeddings are unavailable');
    } finally {
      embedSpy.mockRestore();
    }

    const stored = await testApp.app.mongo.db
      .collection<StatementSeed>('statements')
      .findOne({ _id: seeded.second.id });

    expect(stored?.text).toBe(seeded.second.text);

    const after = await testApp.app.qdrant.client.retrieve(testApp.app.qdrant.collection, {
      ids: [seeded.second.id],
      with_payload: false,
      with_vector: true,
    });

    expect(after[0]?.vector).toEqual(before[0]?.vector);
  });

  it('does not allow a user to update a statement of a foreign source', async () => {
    const sourceId = await createSource();
    const seeded = await seedStatements(sourceId);

    const response = await testApp.graphql<UpdateStatementData>(
      UPDATE_STATEMENT_TEXT_MUTATION,
      { id: seeded.second.id, text: 'Взлом' },
      otherUserToken,
    );

    expect(response.data?.updateStatementText).toBeNull();
    expect(response.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('allows an admin to update any statement', async () => {
    const sourceId = await createSource();
    const seeded = await seedStatements(sourceId);

    const response = await testApp.graphql<UpdateStatementData>(
      UPDATE_STATEMENT_TEXT_MUTATION,
      { id: seeded.second.id, text: 'Правка администратора' },
      adminToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.updateStatementText.text).toBe('Правка администратора');
  });

  it('finds indexed statements by a semantic query through real embeddings and Qdrant', async () => {
    const sourceId = await createSource();
    const seeded = await seedStatements(sourceId);
    const vectors = await testApp.app.embeddings.embedMany([seeded.first.text, seeded.third.text]);
    const firstVector = vectors[0];
    const thirdVector = vectors[1];

    if (firstVector === undefined || thirdVector === undefined) {
      throw new Error('Embeddings gateway did not return vectors for seeded statements');
    }

    await testApp.app.qdrant.client.upsert(testApp.app.qdrant.collection, {
      wait: true,
      points: [
        {
          id: seeded.first.id,
          vector: firstVector,
          payload: { sourceId, researchId: null, authorId: null },
        },
        {
          id: seeded.third.id,
          vector: thirdVector,
          payload: { sourceId, researchId: null, authorId: null },
        },
      ],
    });

    const response = await testApp.graphql<SearchStatementsData>(
      SEARCH_STATEMENTS_QUERY,
      { query: seeded.first.text, sourceId, limit: 10, score: 0.1 },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.searchStatements[0]?.id).toBe(seeded.first.id);
  });

  it('returns VALIDATION_ERROR for invalid identifiers', async () => {
    const sourceResponse = await testApp.graphql<SourceStatementsData>(
      SOURCE_STATEMENTS_QUERY,
      { id: 'invalid' },
      userToken,
    );

    expect(sourceResponse.data?.source).toBeNull();
    expect(sourceResponse.errors?.[0]?.extensions?.code).toBe('VALIDATION_ERROR');

    const statementResponse = await testApp.graphql<UpdateStatementData>(
      UPDATE_STATEMENT_TEXT_MUTATION,
      { id: 'invalid', text: 'Текст' },
      userToken,
    );

    expect(statementResponse.data?.updateStatementText).toBeNull();
    expect(statementResponse.errors?.[0]?.extensions?.code).toBe('VALIDATION_ERROR');
  });
});
