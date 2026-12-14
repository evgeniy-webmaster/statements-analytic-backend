import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';
import { STATEMENTS_EXTRACT_RESULTS_DURABLE, STATEMENTS_EXTRACT_STREAM } from './contract.js';
import type { ExtractResult } from './validation.js';

interface SourceData {
  readonly id: string;
  readonly updatedAt: string;
  readonly processingStatus: string;
  readonly processedAt: string | null;
  readonly isArchived: boolean;
}

interface CreateSourceData {
  readonly createSource: {
    readonly id: string;
    readonly updatedAt: string;
  };
}

interface StartProcessingData {
  readonly startSourceProcessing: SourceData | null;
}

interface ArchiveSourceData {
  readonly archiveSource: boolean | null;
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

interface StoredTask {
  readonly _id: ObjectId;
  readonly kind: string;
  readonly sourceId: ObjectId;
  readonly updatedAt: Date;
  readonly done: boolean;
  readonly error: string | null;
  readonly errorKind: string | null;
  readonly usage: unknown;
  readonly createdAt: Date;
}

interface StoredStatementFixture {
  readonly _id: string;
  readonly sourceId: ObjectId;
  readonly researchId: null;
  readonly authorId: null;
  readonly text: string;
  readonly subtext: null;
  readonly sourceSegments: readonly string[];
  readonly order: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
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

const START_PROCESSING_MUTATION = `
  mutation StartProcessing($id: ID!) {
    startSourceProcessing(id: $id) {
      id
      updatedAt
      processingStatus
      processedAt
      isArchived
    }
  }
`;

const ARCHIVE_SOURCE_MUTATION = `
  mutation ArchiveSource($id: ID!) {
    archiveSource(id: $id)
  }
`;

const ACTIVE_TASKS_SUBSCRIPTION = `
  subscription ActiveTasksChanged {
    activeTasksChanged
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
      db.collection('statementsPairs').deleteMany({}),
      db.collection('authors').deleteMany({}),
      db.collection('tasks').deleteMany({}),
      db.collection('researches').deleteMany({}),
    ]);
  });

  async function createSource(): Promise<{ readonly id: string; readonly updatedAt: string }> {
    const response = await testApp.graphql<CreateSourceData>(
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

  async function startProcessing(sourceId: string): Promise<SourceData> {
    const response = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: sourceId },
      userToken,
    );
    const source = response.data?.startSourceProcessing;

    if (source === undefined || source === null) {
      throw new Error(
        `Source processing was not started: ${response.errors?.[0]?.message ?? 'unknown error'}`,
      );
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

  async function waitForTask(
    sourceId: string,
    predicate: (task: StoredTask) => boolean,
  ): Promise<StoredTask> {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;
    const tasks = testApp.app.mongo.db.collection<StoredTask>('tasks');

    while (Date.now() < deadline) {
      const task = await tasks.findOne({
        kind: 'statements_extract',
        sourceId: new ObjectId(sourceId),
      });

      if (task !== null && predicate(task)) {
        return task;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error(`Extraction task for source ${sourceId} did not reach the expected state`);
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

  async function waitForNoPoints(ids: readonly string[]): Promise<void> {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const points = await retrievePoints(ids);

      if (points.length === 0) {
        return;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error(`Qdrant still contains points for statements ${ids.join(', ')}`);
  }

  async function seedPoint(statementId: string, sourceId: string): Promise<void> {
    await testApp.app.qdrant.client.upsert(testApp.app.qdrant.collection, {
      wait: true,
      points: [
        {
          id: statementId,
          vector: Array.from({ length: testApp.app.qdrant.dimension }, () => 0.1),
          payload: { sourceId, researchId: null, authorId: null },
        },
      ],
    });
  }

  async function publishResultAndWaitForAck(result: ExtractResult): Promise<void> {
    const manager = await testApp.app.nats.jetstream.jetstreamManager();
    const baseline = await manager.consumers.info(
      STATEMENTS_EXTRACT_STREAM,
      STATEMENTS_EXTRACT_RESULTS_DURABLE,
    );

    await testApp.publishExtractResult(result);

    const streamInfo = await manager.streams.info(STATEMENTS_EXTRACT_STREAM);
    const targetSequence = streamInfo.state.last_seq;
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const consumerInfo = await manager.consumers.info(
        STATEMENTS_EXTRACT_STREAM,
        STATEMENTS_EXTRACT_RESULTS_DURABLE,
      );

      if (
        consumerInfo.delivered.stream_seq >= targetSequence &&
        consumerInfo.num_ack_pending <= baseline.num_ack_pending &&
        consumerInfo.num_pending <= baseline.num_pending
      ) {
        return;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error('Extraction result was not acknowledged in time');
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

  it('stores authors, replaces statements and publishes indicator events on success', async () => {
    const source = await createSource();
    const subscription = await testApp.subscribe<{ activeTasksChanged: boolean }>(
      ACTIVE_TASKS_SUBSCRIPTION,
      userToken,
    );
    const firstId = randomUUID();
    const secondId = randomUUID();

    try {
      await subscription.ready();
      await startProcessing(source.id);

      const startedEvent = await subscription.next();

      expect(startedEvent.data?.activeTasksChanged).toBe(true);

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
      const task = await waitForTask(source.id, (current) => current.done);
      const completedEvent = await subscription.next();

      expect(completedEvent.data?.activeTasksChanged).toBe(false);
      expect(processed.processedAt).not.toBeNull();
      expect(processed.statements.map((statement) => statement.id).sort()).toEqual(
        [firstId, secondId].sort(),
      );
      expect(processed.statements[0]?.author).toEqual({
        firstname: 'Иван',
        lastname: 'Иванов',
      });
      expect(task.error).toBeNull();
      expect(task.errorKind).toBeNull();
      expect(task.usage).toBeNull();
      expect(task.done).toBe(true);

      const authors = await testApp.app.mongo.db.collection('authors').find().toArray();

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
    } finally {
      await subscription.close();
    }
  });

  it('clears previous statements and marks the task failed on a pipeline error', async () => {
    const source = await createSource();

    await startProcessing(source.id);

    const db = testApp.app.mongo.db;
    const oldStatementId = randomUUID();
    const now = new Date();

    await db.collection<StoredStatementFixture>('statements').insertOne({
      _id: oldStatementId,
      sourceId: new ObjectId(source.id),
      researchId: null,
      authorId: null,
      text: 'Старый тезис',
      subtext: null,
      sourceSegments: [],
      order: 1,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('statementsPairs').insertOne({
      _id: new ObjectId(),
      researchId: new ObjectId(),
      type: 'contradiction',
      statement1Id: oldStatementId,
      statement2Id: randomUUID(),
      explanation: null,
      pinOrder: null,
      note: null,
      createdAt: now,
    });
    await seedPoint(oldStatementId, source.id);

    const result: ExtractResult = {
      sourceId: source.id,
      updatedAt: source.updatedAt,
      statements: [],
      error: 'Модель вернула невалидный результат',
    };

    await testApp.publishExtractResult(result);

    const processed = await waitForSource(
      source.id,
      (current) => current.processingStatus === 'processed',
    );
    const task = await waitForTask(source.id, (current) => current.done);

    expect(processed.processingStatus).toBe('processed');
    expect(processed.processedAt).not.toBeNull();
    expect(processed.statements).toEqual([]);
    expect(task.done).toBe(true);
    expect(task.error).toBe('Модель вернула невалидный результат');
    expect(task.errorKind).toBe('pipeline');
    await expect(
      db.collection('statements').countDocuments({ sourceId: new ObjectId(source.id) }),
    ).resolves.toBe(0);
    await expect(
      db.collection('statementsPairs').countDocuments({ statement1Id: oldStatementId }),
    ).resolves.toBe(0);
    await waitForNoPoints([oldStatementId]);
  });

  it('terminates the task on archive and ignores a late result', async () => {
    const source = await createSource();

    await startProcessing(source.id);

    const db = testApp.app.mongo.db;
    const oldStatementId = randomUUID();
    const newStatementId = randomUUID();
    const now = new Date();

    await db.collection<StoredStatementFixture>('statements').insertOne({
      _id: oldStatementId,
      sourceId: new ObjectId(source.id),
      researchId: null,
      authorId: null,
      text: 'Старый тезис',
      subtext: null,
      sourceSegments: [],
      order: 1,
      createdAt: now,
      updatedAt: now,
    });
    await seedPoint(oldStatementId, source.id);

    const archived = await testApp.graphql<ArchiveSourceData>(
      ARCHIVE_SOURCE_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(archived.errors).toBeUndefined();
    expect(archived.data?.archiveSource).toBe(true);

    const archivedSource = await db
      .collection<{
        readonly isArchived: boolean;
        readonly processingStatus: string;
      }>('sources')
      .findOne({ _id: new ObjectId(source.id) });
    const terminatedTask = await waitForTask(source.id, (current) => current.done);

    expect(archivedSource?.isArchived).toBe(true);
    expect(archivedSource?.processingStatus).toBe('processed');
    expect(terminatedTask.done).toBe(true);
    expect(terminatedTask.errorKind).toBe('terminated');
    expect(terminatedTask.error).toContain('архивац');
    await expect(
      db.collection('statements').countDocuments({ sourceId: new ObjectId(source.id) }),
    ).resolves.toBe(0);
    await waitForNoPoints([oldStatementId]);

    const lateResult: ExtractResult = {
      sourceId: source.id,
      updatedAt: source.updatedAt,
      error: null,
      statements: [
        {
          id: newStatementId,
          author: null,
          text: 'Поздний тезис',
          subtext: null,
          sourceSegments: [],
          order: 1,
        },
      ],
    };

    await publishResultAndWaitForAck(lateResult);

    const taskAfterLateResult = await db
      .collection<StoredTask>('tasks')
      .findOne({ kind: 'statements_extract', sourceId: new ObjectId(source.id) });

    expect(taskAfterLateResult?.done).toBe(true);
    expect(taskAfterLateResult?.errorKind).toBe('terminated');
    await expect(
      db.collection('statements').countDocuments({ sourceId: new ObjectId(source.id) }),
    ).resolves.toBe(0);
    await expect(db.collection<StoredTask>('tasks').countDocuments({})).resolves.toBe(1);
    expect(await retrievePoints([newStatementId])).toEqual([]);
  });

  it('ignores a result when the extraction task is missing', async () => {
    const source = await createSource();
    const statementId = randomUUID();
    const result: ExtractResult = {
      sourceId: source.id,
      updatedAt: source.updatedAt,
      error: null,
      statements: [
        {
          id: statementId,
          author: null,
          text: 'Тезис без задачи',
          subtext: null,
          sourceSegments: [],
          order: 1,
        },
      ],
    };

    await publishResultAndWaitForAck(result);

    const db = testApp.app.mongo.db;
    const sourceDocument = await db
      .collection<{ readonly processingStatus: string }>('sources')
      .findOne({ _id: new ObjectId(source.id) });

    expect(sourceDocument?.processingStatus).toBe('new');
    await expect(
      db.collection('statements').countDocuments({ sourceId: new ObjectId(source.id) }),
    ).resolves.toBe(0);
    expect(await retrievePoints([statementId])).toEqual([]);
  });
});
