import { randomUUID } from 'node:crypto';
import { ObjectId, type Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type {
  StatementsVectorStore,
  VectorSearchOptions,
  VectorSearchHit,
} from '../../integrations/vector-store.js';
import { createStatementSearchService } from './search.js';
import type { StatementDocument } from './validation.js';

interface FakeSource {
  readonly _id: ObjectId;
  readonly userId: string;
  readonly isArchived: boolean;
}

interface FakeFilter {
  readonly userId?: string;
  readonly isArchived?: boolean;
  readonly _id?: ObjectId | { readonly $in: readonly string[] };
  readonly sourceId?: ObjectId;
}

interface FakeFindResult {
  toArray: () => Promise<unknown[]>;
}

interface FakeCollection {
  find: (filter: FakeFilter) => FakeFindResult;
  findOne: (filter: FakeFilter) => Promise<FakeSource | null>;
}

interface FakeDb {
  collection: (name: string) => FakeCollection;
}

function matchesSource(source: FakeSource, filter: FakeFilter): boolean {
  const idMatches =
    filter._id === undefined ||
    (filter._id instanceof ObjectId && source._id.equals(filter._id)) ||
    (!(filter._id instanceof ObjectId) && filter._id.$in.includes(source._id.toHexString()));

  return (
    idMatches &&
    (filter.isArchived === undefined || source.isArchived === filter.isArchived) &&
    (filter.userId === undefined || source.userId === filter.userId)
  );
}

function createFakeDb(
  sources: readonly FakeSource[],
  statements: readonly StatementDocument[],
): Db {
  const fakeDb: FakeDb = {
    collection(name: string): FakeCollection {
      return {
        find(filter: FakeFilter): FakeFindResult {
          return {
            toArray(): Promise<unknown[]> {
              if (name === 'sources') {
                return Promise.resolve(
                  sources
                    .filter((source) => matchesSource(source, filter))
                    .map((source) => ({
                      _id: source._id,
                    })),
                );
              }

              if (name === 'statements') {
                const ids = filter._id instanceof ObjectId ? [] : (filter._id?.$in ?? []);

                return Promise.resolve(
                  statements.filter(
                    (statement) =>
                      ids.includes(statement._id) &&
                      (filter.sourceId === undefined ||
                        (statement.sourceId !== null &&
                          statement.sourceId.equals(filter.sourceId))),
                  ),
                );
              }

              return Promise.resolve([]);
            },
          };
        },
        findOne(filter: FakeFilter): Promise<FakeSource | null> {
          return Promise.resolve(sources.find((source) => matchesSource(source, filter)) ?? null);
        },
      };
    },
  };

  return fakeDb as unknown as Db;
}

function createStatement(id: string, sourceId: ObjectId): StatementDocument {
  return {
    _id: id,
    sourceId,
    researchId: null,
    authorId: null,
    text: `Тезис ${id}`,
    subtext: null,
    sourceSegments: [],
    order: 1,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

describe('createStatementSearchService', () => {
  it('filters sources by access and returns statements in relevance order', async () => {
    const accessibleSource = new ObjectId();
    const foreignSource = new ObjectId();
    const firstId = randomUUID();
    const secondId = randomUUID();
    const captured: VectorSearchOptions[] = [];
    let embeddedQuery = '';

    const embeddings: EmbeddingsClient = {
      embed(text: string): Promise<number[]> {
        embeddedQuery = text;

        return Promise.resolve([0.1, 0.2]);
      },
      embedMany(): Promise<number[][]> {
        return Promise.resolve([]);
      },
    };
    const vectorStore: StatementsVectorStore = {
      deleteBySource(): Promise<void> {
        return Promise.resolve();
      },
      getVector(): Promise<number[] | null> {
        return Promise.resolve(null);
      },
      upsert(): Promise<void> {
        return Promise.resolve();
      },
      search(options: VectorSearchOptions): Promise<VectorSearchHit[]> {
        captured.push(options);

        return Promise.resolve([
          { id: firstId, score: 0.91 },
          { id: secondId, score: 0.51 },
        ]);
      },
    };
    const db = createFakeDb(
      [
        { _id: accessibleSource, userId: 'user-1', isArchived: false },
        { _id: foreignSource, userId: 'user-2', isArchived: false },
      ],
      [createStatement(firstId, accessibleSource), createStatement(secondId, accessibleSource)],
    );

    const service = createStatementSearchService({ db, embeddings, vectorStore });
    const results = await service.search(
      {
        query: 'запрос',
        sourceId: accessibleSource.toHexString(),
        limit: 20,
        score: 0.43,
      },
      { userId: 'user-1', isAdmin: false },
    );

    expect(embeddedQuery).toBe('запрос');
    expect(captured[0]?.sourceIds).toEqual([accessibleSource.toHexString()]);
    expect(captured[0]?.limit).toBe(20);
    expect(captured[0]?.score).toBe(0.43);
    expect(results.map((statement) => statement.id)).toEqual([firstId, secondId]);
  });

  it('returns an empty list when the source is not accessible', async () => {
    const foreignSource = new ObjectId();
    const embeddings: EmbeddingsClient = {
      embed(): Promise<number[]> {
        return Promise.reject(new Error('Embeddings must not be called'));
      },
      embedMany(): Promise<number[][]> {
        return Promise.resolve([]);
      },
    };
    const vectorStore: StatementsVectorStore = {
      deleteBySource(): Promise<void> {
        return Promise.resolve();
      },
      getVector(): Promise<number[] | null> {
        return Promise.resolve(null);
      },
      upsert(): Promise<void> {
        return Promise.resolve();
      },
      search(): Promise<VectorSearchHit[]> {
        return Promise.reject(new Error('Vector search must not be called'));
      },
    };

    const service = createStatementSearchService({
      db: createFakeDb([{ _id: foreignSource, userId: 'user-2', isArchived: false }], []),
      embeddings,
      vectorStore,
    });

    await expect(
      service.search(
        {
          query: 'запрос',
          sourceId: foreignSource.toHexString(),
          limit: 20,
          score: 0.43,
        },
        { userId: 'user-1', isAdmin: false },
      ),
    ).resolves.toEqual([]);
  });
});
