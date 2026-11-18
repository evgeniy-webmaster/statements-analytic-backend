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
  readonly _id?: { readonly $in: readonly string[] };
}

interface FakeFindResult {
  toArray: () => Promise<unknown[]>;
}

interface FakeCollection {
  find: (filter: FakeFilter) => FakeFindResult;
}

interface FakeDb {
  collection: (name: string) => FakeCollection;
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
                    .filter(
                      (source) =>
                        (filter.isArchived === undefined ||
                          source.isArchived === filter.isArchived) &&
                        (filter.userId === undefined || source.userId === filter.userId),
                    )
                    .map((source) => ({ _id: source._id })),
                );
              }

              if (name === 'statements') {
                const ids = filter._id?.$in ?? [];

                return Promise.resolve(
                  statements.filter((statement) => ids.includes(statement._id)),
                );
              }

              return Promise.resolve([]);
            },
          };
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
      { query: 'запрос', limit: 20, score: 0.43 },
      { userId: 'user-1', isAdmin: false },
    );

    expect(embeddedQuery).toBe('запрос');
    expect(captured[0]?.sourceIds).toEqual([accessibleSource.toHexString()]);
    expect(captured[0]?.limit).toBe(20);
    expect(captured[0]?.score).toBe(0.43);
    expect(results.map((statement) => statement.id)).toEqual([firstId, secondId]);
  });

  it('returns an empty list when the user has no accessible sources', async () => {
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
      upsert(): Promise<void> {
        return Promise.resolve();
      },
      search(): Promise<VectorSearchHit[]> {
        return Promise.reject(new Error('Vector search must not be called'));
      },
    };

    const service = createStatementSearchService({
      db: createFakeDb([], []),
      embeddings,
      vectorStore,
    });

    await expect(
      service.search(
        { query: 'запрос', limit: 20, score: 0.43 },
        { userId: 'user-1', isAdmin: false },
      ),
    ).resolves.toEqual([]);
  });
});
