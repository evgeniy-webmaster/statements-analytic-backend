import { randomUUID } from 'node:crypto';
import { ObjectId, type Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type {
  StatementVectorPoint,
  StatementsVectorStore,
} from '../../integrations/vector-store.js';
import { createStatementsService, toStatement } from './service.js';
import type { StatementDocument } from './validation.js';

const createdAt = new Date('2026-01-01T00:00:00.000Z');

function createDocument(overrides: Partial<StatementDocument> = {}): StatementDocument {
  return {
    _id: randomUUID(),
    sourceId: new ObjectId(),
    researchId: null,
    authorId: null,
    text: 'Тезис',
    subtext: null,
    sourceSegments: ['Цитата'],
    order: 1,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('toStatement', () => {
  it('maps MongoDB values to the GraphQL DTO', () => {
    const document = createDocument();

    expect(toStatement(document)).toEqual({
      id: document._id,
      sourceId: document.sourceId?.toHexString() ?? null,
      researchId: null,
      authorId: null,
      text: 'Тезис',
      subtext: null,
      sourceSegments: ['Цитата'],
      order: 1,
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
    });
  });

  it('maps a statement created in a research', () => {
    const researchId = new ObjectId();
    const document = createDocument({ sourceId: null, researchId });

    expect(toStatement(document)).toMatchObject({
      sourceId: null,
      researchId: researchId.toHexString(),
    });
  });

  it('maps authorId, subtext, sourceSegments and order', () => {
    const authorId = new ObjectId();
    const document = createDocument({
      authorId,
      subtext: 'Сарказм',
      sourceSegments: ['Первая цитата', 'Вторая цитата'],
      order: 42,
    });

    expect(toStatement(document)).toMatchObject({
      authorId: authorId.toHexString(),
      subtext: 'Сарказм',
      sourceSegments: ['Первая цитата', 'Вторая цитата'],
      order: 42,
    });
  });
});

interface FakeCollectionOptions {
  readonly findOne?: (filter: Record<string, unknown>) => Promise<unknown>;
  readonly findOneAndUpdate?: (
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ) => Promise<StatementDocument | null>;
}

function createFakeDb(options: {
  readonly statements: FakeCollectionOptions;
  readonly sources?: FakeCollectionOptions;
  readonly researches?: FakeCollectionOptions;
}): Db {
  return {
    collection(name: string): unknown {
      if (name === 'statements') {
        return {
          findOne: options.statements.findOne,
          findOneAndUpdate: options.statements.findOneAndUpdate,
        };
      }

      if (name === 'sources') {
        return {
          findOne: options.sources?.findOne ?? ((): Promise<null> => Promise.resolve(null)),
        };
      }

      if (name === 'researches') {
        return {
          findOne: options.researches?.findOne ?? ((): Promise<null> => Promise.resolve(null)),
        };
      }

      throw new Error(`Unexpected collection ${name}`);
    },
  } as unknown as Db;
}

function createEmbeddings(embed: (text: string) => Promise<number[]>): EmbeddingsClient {
  return {
    embed,
    embedMany(): Promise<number[][]> {
      return Promise.resolve([]);
    },
  };
}

function createVectorStore(overrides: {
  readonly getVector?: (id: string) => Promise<number[] | null>;
  readonly upsert?: (
    points: readonly StatementVectorPoint[],
    vectors: readonly (readonly number[])[],
  ) => Promise<void>;
}): StatementsVectorStore {
  return {
    deleteBySource(): Promise<void> {
      return Promise.resolve();
    },
    getVector(id: string): Promise<number[] | null> {
      return overrides.getVector?.(id) ?? Promise.resolve(null);
    },
    upsert(
      points: readonly StatementVectorPoint[],
      vectors: readonly (readonly number[])[],
    ): Promise<void> {
      return overrides.upsert?.(points, vectors) ?? Promise.resolve();
    },
    search(): Promise<never[]> {
      return Promise.resolve([]);
    },
  };
}

describe('createStatementsService.updateText', () => {
  it('recomputes the vector and updates a source statement', async () => {
    const statementId = randomUUID();
    const sourceId = new ObjectId();
    const authorId = new ObjectId();
    const updatedAt = new Date('2026-02-01T00:00:00.000Z');
    const existing = createDocument({ _id: statementId, sourceId, authorId });
    const embedded: string[] = [];
    const upserted: Array<{
      readonly points: readonly StatementVectorPoint[];
      readonly vectors: readonly (readonly number[])[];
    }> = [];
    let stored = existing;

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(stored),
          findOneAndUpdate: (_filter, update) => {
            const set = update.$set as { readonly text: string; readonly updatedAt: Date };

            stored = { ...stored, text: set.text, updatedAt: set.updatedAt };

            return Promise.resolve(stored);
          },
        },
        sources: {
          findOne: () => Promise.resolve({ _id: sourceId }),
        },
      }),
      embeddings: createEmbeddings((text) => {
        embedded.push(text);

        return Promise.resolve([0.6, 0.4]);
      }),
      vectorStore: createVectorStore({
        getVector: () => Promise.resolve([0.1, 0.9]),
        upsert: (points, vectors) => {
          upserted.push({ points, vectors });

          return Promise.resolve();
        },
      }),
      now: () => updatedAt,
    });

    const result = await service.updateText(
      { id: statementId, text: 'Новый текст' },
      { userId: 'user-1', isAdmin: false },
    );

    expect(embedded).toEqual(['Новый текст']);
    expect(upserted).toHaveLength(1);
    expect(upserted[0]?.points).toEqual([
      {
        id: statementId,
        sourceId: sourceId.toHexString(),
        researchId: null,
        authorId: authorId.toHexString(),
        text: 'Новый текст',
      },
    ]);
    expect(upserted[0]?.vectors).toEqual([[0.6, 0.4]]);
    expect(result).toMatchObject({
      id: statementId,
      text: 'Новый текст',
      updatedAt: updatedAt.toISOString(),
    });
  });

  it('updates a research statement and keeps its metadata', async () => {
    const statementId = randomUUID();
    const researchId = new ObjectId();
    const existing = createDocument({
      _id: statementId,
      sourceId: null,
      researchId,
    });
    const upserted: Array<{
      readonly points: readonly StatementVectorPoint[];
      readonly vectors: readonly (readonly number[])[];
    }> = [];

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(existing),
          findOneAndUpdate: (_filter, update) => {
            const set = update.$set as { readonly text: string; readonly updatedAt: Date };

            return Promise.resolve({ ...existing, text: set.text, updatedAt: set.updatedAt });
          },
        },
        researches: {
          findOne: () => Promise.resolve({ _id: researchId }),
        },
      }),
      embeddings: createEmbeddings(() => Promise.resolve([0.2, 0.8])),
      vectorStore: createVectorStore({
        getVector: () => Promise.resolve([0.5, 0.5]),
        upsert: (points, vectors) => {
          upserted.push({ points, vectors });

          return Promise.resolve();
        },
      }),
    });

    const result = await service.updateText(
      { id: statementId, text: 'Тезис исследования' },
      { userId: 'user-1', isAdmin: false },
    );

    expect(upserted[0]?.points[0]).toEqual({
      id: statementId,
      sourceId: null,
      researchId: researchId.toHexString(),
      authorId: null,
      text: 'Тезис исследования',
    });
    expect(result.text).toBe('Тезис исследования');
  });

  it('does not change MongoDB or Qdrant when embedding fails', async () => {
    const statementId = randomUUID();
    const sourceId = new ObjectId();
    const existing = createDocument({ _id: statementId, sourceId });
    let mongoUpdated = false;
    let vectorTouched = false;

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(existing),
          findOneAndUpdate: () => {
            mongoUpdated = true;

            return Promise.resolve(existing);
          },
        },
        sources: {
          findOne: () => Promise.resolve({ _id: sourceId }),
        },
      }),
      embeddings: createEmbeddings(() => Promise.reject(new Error('Embeddings failed'))),
      vectorStore: createVectorStore({
        getVector: () => {
          vectorTouched = true;

          return Promise.resolve([0.1]);
        },
        upsert: () => {
          vectorTouched = true;

          return Promise.resolve();
        },
      }),
    });

    await expect(
      service.updateText(
        { id: statementId, text: 'Новый текст' },
        { userId: 'user-1', isAdmin: false },
      ),
    ).rejects.toThrow('Embeddings failed');
    expect(mongoUpdated).toBe(false);
    expect(vectorTouched).toBe(false);
  });

  it('does not change MongoDB when vector upsert fails', async () => {
    const statementId = randomUUID();
    const sourceId = new ObjectId();
    const existing = createDocument({ _id: statementId, sourceId });
    let mongoUpdated = false;

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(existing),
          findOneAndUpdate: () => {
            mongoUpdated = true;

            return Promise.resolve(existing);
          },
        },
        sources: {
          findOne: () => Promise.resolve({ _id: sourceId }),
        },
      }),
      embeddings: createEmbeddings(() => Promise.resolve([0.3, 0.7])),
      vectorStore: createVectorStore({
        getVector: () => Promise.resolve([0.1, 0.9]),
        upsert: () => Promise.reject(new Error('Qdrant failed')),
      }),
    });

    await expect(
      service.updateText(
        { id: statementId, text: 'Новый текст' },
        { userId: 'user-1', isAdmin: false },
      ),
    ).rejects.toThrow('Qdrant failed');
    expect(mongoUpdated).toBe(false);
  });

  it('restores the previous vector when MongoDB update throws', async () => {
    const statementId = randomUUID();
    const sourceId = new ObjectId();
    const existing = createDocument({ _id: statementId, sourceId, text: 'Старый текст' });
    const upserted: Array<{
      readonly points: readonly StatementVectorPoint[];
      readonly vectors: readonly (readonly number[])[];
    }> = [];

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(existing),
          findOneAndUpdate: () => Promise.reject(new Error('Mongo failed')),
        },
        sources: {
          findOne: () => Promise.resolve({ _id: sourceId }),
        },
      }),
      embeddings: createEmbeddings(() => Promise.resolve([0.3, 0.7])),
      vectorStore: createVectorStore({
        getVector: () => Promise.resolve([0.1, 0.9]),
        upsert: (points, vectors) => {
          upserted.push({ points, vectors });

          return Promise.resolve();
        },
      }),
    });

    await expect(
      service.updateText(
        { id: statementId, text: 'Новый текст' },
        { userId: 'user-1', isAdmin: false },
      ),
    ).rejects.toThrow('Mongo failed');
    expect(upserted).toHaveLength(2);
    expect(upserted[1]?.points[0]).toMatchObject({ id: statementId, text: 'Старый текст' });
    expect(upserted[1]?.vectors).toEqual([[0.1, 0.9]]);
  });

  it('restores the previous vector when MongoDB returns null', async () => {
    const statementId = randomUUID();
    const sourceId = new ObjectId();
    const existing = createDocument({ _id: statementId, sourceId, text: 'Старый текст' });
    const upsertedVectors: Array<readonly (readonly number[])[]> = [];

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(existing),
          findOneAndUpdate: () => Promise.resolve(null),
        },
        sources: {
          findOne: () => Promise.resolve({ _id: sourceId }),
        },
      }),
      embeddings: createEmbeddings(() => Promise.resolve([0.3, 0.7])),
      vectorStore: createVectorStore({
        getVector: () => Promise.resolve([0.1, 0.9]),
        upsert: (_points, vectors) => {
          upsertedVectors.push(vectors);

          return Promise.resolve();
        },
      }),
    });

    await expect(
      service.updateText(
        { id: statementId, text: 'Новый текст' },
        { userId: 'user-1', isAdmin: false },
      ),
    ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
    expect(upsertedVectors).toEqual([[[0.3, 0.7]], [[0.1, 0.9]]]);
  });

  it('throws an explicit error without vector dependencies', async () => {
    const statementId = randomUUID();
    const sourceId = new ObjectId();
    const existing = createDocument({ _id: statementId, sourceId });
    let mongoUpdated = false;

    const service = createStatementsService({
      db: createFakeDb({
        statements: {
          findOne: () => Promise.resolve(existing),
          findOneAndUpdate: () => {
            mongoUpdated = true;

            return Promise.resolve(existing);
          },
        },
        sources: {
          findOne: () => Promise.resolve({ _id: sourceId }),
        },
      }),
    });

    await expect(
      service.updateText(
        { id: statementId, text: 'Новый текст' },
        { userId: 'user-1', isAdmin: false },
      ),
    ).rejects.toThrow('Обновление вектора тезиса недоступно');
    expect(mongoUpdated).toBe(false);
  });
});
