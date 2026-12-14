import { ObjectId, type Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import type { ExtractTaskDocument } from '../analysis/validation.js';
import type { ProcessingQueue } from './processing-queue.js';
import { createSourcesService, toSource, type SourceTaskEvents } from './service.js';
import type { SourceDocument } from './validation.js';

const createdAt = new Date('2026-01-01T00:00:00.000Z');

function createDocument(overrides: Partial<SourceDocument> = {}): SourceDocument {
  return {
    _id: new ObjectId(),
    title: 'Заголовок',
    userId: 'user-1',
    type: 'text',
    text: 'Текст',
    processingStatus: 'new',
    createdAt,
    updatedAt: createdAt,
    processedAt: null,
    isArchived: false,
    ...overrides,
  };
}

interface FakeStartDb {
  readonly db: Db;
  readonly getSource: () => SourceDocument;
  readonly getTasks: () => ReadonlyArray<ExtractTaskDocument>;
  readonly insertOne: ReturnType<typeof vi.fn>;
}

function createFakeStartDb(
  initialSource: SourceDocument,
  options: {
    readonly existingTask?: ExtractTaskDocument | null;
    readonly insertError?: Error;
  } = {},
): FakeStartDb {
  let source = initialSource;
  const storedTasks: ExtractTaskDocument[] = [];
  const sources = {
    findOne: vi.fn((): Promise<SourceDocument> => Promise.resolve(source)),
    findOneAndUpdate: vi.fn(
      (
        _filter: unknown,
        update: { readonly $set: Partial<SourceDocument> },
      ): Promise<SourceDocument> => {
        source = { ...source, ...update.$set };
        return Promise.resolve(source);
      },
    ),
    updateOne: vi.fn(
      (_filter: unknown, update: { readonly $set: Partial<SourceDocument> }): Promise<unknown> => {
        source = { ...source, ...update.$set };
        return Promise.resolve({ modifiedCount: 1 });
      },
    ),
  };
  const insertOne = vi.fn((document: ExtractTaskDocument): Promise<unknown> => {
    if (options.insertError !== undefined) {
      return Promise.reject(options.insertError);
    }

    storedTasks.push(document);
    return Promise.resolve({ acknowledged: true });
  });
  const tasks = {
    findOne: vi.fn((): Promise<ExtractTaskDocument | null> => {
      if (options.existingTask === undefined) {
        return Promise.resolve(storedTasks[0] ?? null);
      }

      return Promise.resolve(options.existingTask);
    }),
    insertOne,
    deleteOne: vi.fn((filter: { readonly _id: ObjectId }): Promise<unknown> => {
      const index = storedTasks.findIndex((task) => task._id.equals(filter._id));

      if (index >= 0) {
        storedTasks.splice(index, 1);
      }

      return Promise.resolve({ deletedCount: index >= 0 ? 1 : 0 });
    }),
  };
  const db = {
    collection: (name: string): unknown => {
      if (name === 'sources') {
        return sources;
      }

      if (name === 'tasks') {
        return tasks;
      }

      return {
        find: vi.fn(() => ({ toArray: (): Promise<unknown[]> => Promise.resolve([]) })),
      };
    },
  } as unknown as Db;

  return {
    db,
    getSource: (): SourceDocument => source,
    getTasks: (): ReadonlyArray<ExtractTaskDocument> => storedTasks,
    insertOne,
  };
}

function createQueue(options: { readonly error?: Error } = {}): {
  readonly queue: ProcessingQueue;
  readonly enqueue: ReturnType<typeof vi.fn>;
} {
  const enqueue = vi.fn((): Promise<void> => {
    if (options.error !== undefined) {
      return Promise.reject(options.error);
    }

    return Promise.resolve();
  });

  return { queue: { enqueue }, enqueue };
}

function createVectorStore(): StatementsVectorStore {
  return {
    deleteBySource: vi.fn((): Promise<void> => Promise.resolve()),
    getVector: vi.fn((): Promise<number[] | null> => Promise.resolve(null)),
    upsert: vi.fn((): Promise<void> => Promise.resolve()),
    search: vi.fn((): Promise<never[]> => Promise.resolve([])),
  };
}

function createTaskEvents(): {
  readonly taskEvents: SourceTaskEvents;
  readonly notifySourceChanged: ReturnType<typeof vi.fn>;
} {
  const notifySourceChanged = vi.fn((): Promise<void> => Promise.resolve());

  return { taskEvents: { notifySourceChanged }, notifySourceChanged };
}

describe('toSource', () => {
  it('maps MongoDB values to the GraphQL DTO', () => {
    const document = createDocument();

    expect(toSource(document)).toEqual({
      id: document._id.toHexString(),
      title: 'Заголовок',
      userId: 'user-1',
      type: 'text',
      text: 'Текст',
      processingStatus: 'new',
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
      processedAt: null,
      isArchived: false,
    });
  });

  it('maps processedAt, status and archive flags', () => {
    const processedAt = new Date('2026-02-02T00:00:00.000Z');
    const document = createDocument({
      processingStatus: 'processed',
      processedAt,
      isArchived: true,
    });

    expect(toSource(document)).toMatchObject({
      processingStatus: 'processed',
      processedAt: processedAt.toISOString(),
      isArchived: true,
    });
  });
});

describe('createSourcesService.startProcessing', () => {
  const scope = { userId: 'user-1', isAdmin: false };
  const now = new Date('2026-03-03T00:00:00.000Z');

  it('creates an extraction task, publishes it and notifies about the change', async () => {
    const source = createDocument();
    const fake = createFakeStartDb(source);
    const { queue, enqueue } = createQueue();
    const { taskEvents, notifySourceChanged } = createTaskEvents();
    const service = createSourcesService({
      db: fake.db,
      queue,
      vectorStore: createVectorStore(),
      taskEvents,
      now: (): Date => now,
    });

    const result = await service.startProcessing(source._id.toHexString(), scope);

    expect(result.processingStatus).toBe('processing');
    expect(result.processedAt).toBeNull();
    expect(enqueue).toHaveBeenCalledWith({
      sourceId: source._id.toHexString(),
      text: source.text,
      updatedAt: source.updatedAt.toISOString(),
    });

    const task = fake.getTasks()[0];

    expect(task).toMatchObject({
      kind: 'statements_extract',
      sourceId: source._id,
      updatedAt: source.updatedAt,
      done: false,
      error: null,
      errorKind: null,
      usage: null,
      createdAt: now,
    });
    expect(notifySourceChanged).toHaveBeenCalledWith(source._id);
  });

  it('reuses an existing extraction task with the same version', async () => {
    const source = createDocument();
    const existingTask: ExtractTaskDocument = {
      _id: new ObjectId(),
      kind: 'statements_extract',
      sourceId: source._id,
      updatedAt: source.updatedAt,
      done: false,
      error: null,
      errorKind: null,
      usage: null,
      createdAt: createdAt,
    };
    const fake = createFakeStartDb(source, { existingTask });
    const { queue } = createQueue();
    const { taskEvents } = createTaskEvents();
    const service = createSourcesService({
      db: fake.db,
      queue,
      vectorStore: createVectorStore(),
      taskEvents,
      now: (): Date => now,
    });

    await service.startProcessing(source._id.toHexString(), scope);

    expect(fake.insertOne).not.toHaveBeenCalled();
    expect(fake.getTasks()).toHaveLength(0);
  });

  it('rolls back source status and removes the created task when publication fails', async () => {
    const processedAt = new Date('2026-01-02T00:00:00.000Z');
    const source = createDocument({ processedAt });
    const fake = createFakeStartDb(source);
    const { queue, enqueue } = createQueue({ error: new Error('PubAck timeout') });
    const { taskEvents, notifySourceChanged } = createTaskEvents();
    const service = createSourcesService({
      db: fake.db,
      queue,
      vectorStore: createVectorStore(),
      taskEvents,
      now: (): Date => now,
    });

    await expect(service.startProcessing(source._id.toHexString(), scope)).rejects.toThrow(
      'PubAck timeout',
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(fake.getTasks()).toHaveLength(0);
    expect(fake.getSource().processingStatus).toBe('new');
    expect(fake.getSource().processedAt?.toISOString()).toBe(processedAt.toISOString());
    expect(notifySourceChanged).not.toHaveBeenCalled();
  });

  it.each(['processing', 'processed'])('rejects start from the %s status', async (status) => {
    const source = createDocument({
      processingStatus: status as SourceDocument['processingStatus'],
    });
    const fake = createFakeStartDb(source);
    const { queue, enqueue } = createQueue();
    const { taskEvents } = createTaskEvents();
    const service = createSourcesService({
      db: fake.db,
      queue,
      vectorStore: createVectorStore(),
      taskEvents,
      now: (): Date => now,
    });

    await expect(service.startProcessing(source._id.toHexString(), scope)).rejects.toMatchObject({
      extensions: { code: 'CONFLICT' },
    });
    expect(enqueue).not.toHaveBeenCalled();
  });
});
