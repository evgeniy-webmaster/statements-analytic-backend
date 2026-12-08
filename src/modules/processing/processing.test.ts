import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';
import type { ExtractResult } from './validation.js';

interface SourceData {
  readonly createSource: {
    readonly id: string;
    readonly updatedAt: string;
  };
}

interface SourceStatementsData {
  readonly source: {
    readonly processingStatus: string;
    readonly processedAt: string | null;
    readonly statements: ReadonlyArray<{
      readonly id: string;
      readonly text: string;
      readonly authorId: string | null;
      readonly author: { readonly firstname: string; readonly lastname: string } | null;
    }>;
  } | null;
}

interface StoredPoint {
  readonly id: string | number;
  readonly payload?: unknown;
  readonly vector?: unknown;
}

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($title: String!, $type: SourceType!, $text: String!) {
    createSource(title: $title, type: $type, text: $text) {
      id
      updatedAt
    }
  }
`;

const SOURCE_STATEMENTS_QUERY = `
  query SourceStatements($id: ID!) {
    source(id: $id) {
      processingStatus
      processedAt
      statements {
        id
        text
        authorId
        author {
          firstname
          lastname
        }
      }
    }
  }
`;

const WAIT_TIMEOUT_MS = 10_000;
const WAIT_STEP_MS = 50;

describe('statements extraction results [integration]', () => {
  let testApp: TestApp;
  let userToken: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    userToken = testApp.token('user-1', ['user']);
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

  async function createSource(): Promise<{ readonly id: string; readonly updatedAt: string }> {
    const response = await testApp.graphql<SourceData>(
      CREATE_SOURCE_MUTATION,
      { title: 'Источник', type: 'text', text: 'Текст источника' },
      userToken,
    );
    const source = response.data?.createSource;

    if (source === undefined) {
      throw new Error('Source was not created');
    }

    return source;
  }

  async function waitForSource(
    id: string,
    predicate: (source: NonNullable<SourceStatementsData['source']>) => boolean,
  ): Promise<NonNullable<SourceStatementsData['source']>> {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const response = await testApp.graphql<SourceStatementsData>(
        SOURCE_STATEMENTS_QUERY,
        { id },
        userToken,
      );
      const source = response.data?.source;

      if (source !== undefined && source !== null && predicate(source)) {
        return source;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error(`Source ${id} did not reach the expected state in time`);
  }

  async function retrievePoints(ids: readonly string[]): Promise<ReadonlyArray<StoredPoint>> {
    return testApp.app.qdrant.client.retrieve(testApp.app.qdrant.collection, {
      ids: [...ids],
      with_payload: true,
      with_vector: true,
    });
  }

  async function waitForPoints(ids: readonly string[]): Promise<ReadonlyArray<StoredPoint>> {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const points = await retrievePoints(ids);

      if (points.length === ids.length) {
        return points;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error(`Qdrant did not receive points for statements ${ids.join(', ')} in time`);
  }

  function storedVector(point: StoredPoint): readonly number[] {
    if (!Array.isArray(point.vector)) {
      throw new Error(`Point ${String(point.id)} does not contain a dense vector`);
    }

    const vector: readonly unknown[] = point.vector;

    if (!vector.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error(`Point ${String(point.id)} contains an invalid vector`);
    }

    return vector as readonly number[];
  }

  it('receives embeddings from the configured gateway', async () => {
    const vectors = await testApp.app.embeddings.embedMany([
      'Бюджет города вырос на десять процентов',
      'Космический корабль вышел на орбиту',
    ]);
    const dimension = testApp.app.qdrant.dimension;

    expect(vectors).toHaveLength(2);

    for (const vector of vectors) {
      expect(vector).toHaveLength(dimension);
      expect(vector.every((value) => Number.isFinite(value))).toBe(true);
      expect(vector.some((value) => value !== 0)).toBe(true);
    }

    expect(vectors[0]).not.toEqual(vectors[1]);
  });

  it('marks the source as failed for a terminal pipeline error', async () => {
    const source = await createSource();
    const result: ExtractResult = {
      sourceId: source.id,
      updatedAt: source.updatedAt,
      statements: [],
      error: 'Модель вернула невалидный результат',
    };

    await testApp.publishExtractResult(result);

    const processed = await waitForSource(
      source.id,
      (current) => current.processingStatus === 'failed',
    );

    expect(processed.processingStatus).toBe('failed');
    expect(processed.statements).toEqual([]);
  });

  it('stores authors and replaces the source statements on success', async () => {
    const source = await createSource();
    const firstId = randomUUID();
    const secondId = randomUUID();
    const author = {
      firstname: 'Иван',
      lastname: 'Иванов',
      middlename: 'Иванович',
      description: 'Политик',
    };
    const result: ExtractResult = {
      sourceId: source.id,
      updatedAt: source.updatedAt,
      error: null,
      statements: [
        {
          id: firstId,
          author,
          text: 'Первый тезис',
          subtext: null,
          sourceSegments: ['Цитата 1'],
          order: 1,
        },
        {
          id: secondId,
          author,
          text: 'Второй тезис',
          subtext: 'Сарказм',
          sourceSegments: ['Цитата 2'],
          order: 2,
        },
      ],
    };

    await testApp.publishExtractResult(result);

    const processed = await waitForSource(
      source.id,
      (current) => current.processingStatus === 'processed',
    );
    const points = await waitForPoints([firstId, secondId]);
    const authors = await testApp.app.mongo.db.collection('authors').find().toArray();

    expect(processed.processedAt).not.toBeNull();
    expect(processed.statements.map((statement) => statement.id).sort()).toEqual(
      [firstId, secondId].sort(),
    );
    expect(processed.statements[0]?.author).toEqual({
      firstname: 'Иван',
      lastname: 'Иванов',
    });
    expect(authors).toHaveLength(1);

    const authorId = authors[0]?._id.toHexString();
    const pointsById = new Map(points.map((point) => [String(point.id), point]));

    expect([...pointsById.keys()].sort()).toEqual([firstId, secondId].sort());

    const firstPoint = pointsById.get(firstId);
    const secondPoint = pointsById.get(secondId);

    if (firstPoint === undefined || secondPoint === undefined) {
      throw new Error('Qdrant did not return all indexed statements');
    }

    for (const point of [firstPoint, secondPoint]) {
      expect(point.payload).toEqual({ sourceId: source.id, researchId: null, authorId });
      expect(storedVector(point)).toHaveLength(testApp.app.qdrant.dimension);
    }

    expect(storedVector(firstPoint)).not.toEqual(storedVector(secondPoint));
  });
});
