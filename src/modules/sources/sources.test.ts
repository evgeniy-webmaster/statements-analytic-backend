import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';

interface SourceData {
  readonly id: string;
  readonly title: string;
  readonly userId: string;
  readonly type: string;
  readonly text: string;
  readonly processingStatus: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly processedAt: string | null;
  readonly isArchived: boolean;
}

interface SourcesData {
  readonly sources: ReadonlyArray<SourceData>;
}

interface SourceDataResult {
  readonly source: SourceData | null;
}

interface CreateSourceData {
  readonly createSource: SourceData;
}

interface UpdateSourceData {
  readonly updateSourceTitle: SourceData;
}

interface UpdateSourceTextData {
  readonly updateSourceText: SourceData;
}

interface ArchiveSourceData {
  readonly archiveSource: boolean;
}

interface StartProcessingData {
  readonly startSourceProcessing: SourceData | null;
}

interface CreateResearchData {
  readonly createResearch: {
    readonly id: string;
  };
}

interface StoredExtractTask {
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

const SOURCE_FIELDS = `
  id
  title
  userId
  type
  text
  processingStatus
  createdAt
  updatedAt
  processedAt
  isArchived
`;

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

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($title: String!, $type: SourceType!, $text: String!) {
    createSource(title: $title, type: $type, text: $text) {
      ${SOURCE_FIELDS}
    }
  }
`;

const UPDATE_SOURCE_TITLE_MUTATION = `
  mutation UpdateSourceTitle($id: ID!, $title: String!) {
    updateSourceTitle(id: $id, title: $title) {
      ${SOURCE_FIELDS}
    }
  }
`;

const UPDATE_SOURCE_TEXT_MUTATION = `
  mutation UpdateSourceText($id: ID!, $text: String!) {
    updateSourceText(id: $id, text: $text) {
      ${SOURCE_FIELDS}
    }
  }
`;

const ARCHIVE_SOURCE_MUTATION = `
  mutation ArchiveSource($id: ID!) {
    archiveSource(id: $id)
  }
`;

const START_PROCESSING_MUTATION = `
  mutation StartProcessing($id: ID!) {
    startSourceProcessing(id: $id) {
      ${SOURCE_FIELDS}
    }
  }
`;

const SOURCE_QUERY = `
  query Source($id: ID!) {
    source(id: $id) {
      ${SOURCE_FIELDS}
    }
  }
`;

const CREATE_RESEARCH_MUTATION = `
  mutation CreateResearch {
    createResearch {
      id
    }
  }
`;

const ACTIVE_TASKS_SUBSCRIPTION = `
  subscription ActiveTasksChanged {
    activeTasksChanged
  }
`;

const SOURCES_QUERY = `
  query Sources {
    sources {
      ${SOURCE_FIELDS}
    }
  }
`;

describe('sources GraphQL module [integration]', () => {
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
      db.collection('tasks').deleteMany({}),
      db.collection('statementsPairs').deleteMany({}),
      db.collection('researches').deleteMany({}),
    ]);
  });

  async function createSource(
    token: string = userToken,
    input: { readonly title: string; readonly type: string; readonly text: string } = {
      title: 'Заголовок',
      type: 'text',
      text: 'Текст источника',
    },
  ): Promise<SourceData> {
    const response = await testApp.graphql<CreateSourceData>(
      CREATE_SOURCE_MUTATION,
      { title: input.title, type: input.type, text: input.text },
      token,
    );

    expect(response.errors).toBeUndefined();

    const source = response.data?.createSource;

    if (source === undefined) {
      throw new Error('Source was not created');
    }

    return source;
  }

  it('creates a source owned by the current user', async () => {
    const source = await createSource(userToken, {
      title: '  Заголовок  ',
      type: 'text',
      text: 'Текст источника',
    });

    expect(source).toMatchObject({
      title: 'Заголовок',
      userId: 'user-1',
      type: 'text',
      text: 'Текст источника',
      processingStatus: 'new',
      processedAt: null,
      isArchived: false,
    });
    expect(source.createdAt).toBe(source.updatedAt);
    expect(new Date(source.createdAt).toISOString()).toBe(source.createdAt);
  });

  it('rejects unauthenticated and unauthorized access', async () => {
    const unauthenticated = await testApp.graphql<CreateSourceData>(CREATE_SOURCE_MUTATION, {
      title: 'Заголовок',
      type: 'text',
      text: 'Текст',
    });

    expect(unauthenticated.data?.createSource).toBeNull();
    expect(unauthenticated.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const forbidden = await testApp.graphql<CreateSourceData>(
      CREATE_SOURCE_MUTATION,
      { title: 'Заголовок', type: 'text', text: 'Текст' },
      testApp.token('viewer-1', ['viewer']),
    );

    expect(forbidden.data?.createSource).toBeNull();
    expect(forbidden.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
  });

  it('changes updatedAt only when text changes', async () => {
    const source = await createSource();
    const db = testApp.app.mongo.db;
    const knownUpdatedAt = new Date('2026-01-01T00:00:00.000Z');
    const knownProcessedAt = new Date('2026-01-02T00:00:00.000Z');

    await db.collection('sources').updateOne(
      { _id: new ObjectId(source.id) },
      {
        $set: {
          processingStatus: 'processed',
          processedAt: knownProcessedAt,
          updatedAt: knownUpdatedAt,
        },
      },
    );

    const titleResponse = await testApp.graphql<UpdateSourceData>(
      UPDATE_SOURCE_TITLE_MUTATION,
      { id: source.id, title: 'Новый заголовок' },
      userToken,
    );

    expect(titleResponse.errors).toBeUndefined();
    expect(titleResponse.data?.updateSourceTitle).toMatchObject({
      title: 'Новый заголовок',
      processingStatus: 'processed',
      processedAt: knownProcessedAt.toISOString(),
      updatedAt: knownUpdatedAt.toISOString(),
    });

    const textResponse = await testApp.graphql<UpdateSourceTextData>(
      UPDATE_SOURCE_TEXT_MUTATION,
      { id: source.id, text: 'Новый текст' },
      userToken,
    );

    expect(textResponse.errors).toBeUndefined();
    expect(textResponse.data?.updateSourceText).toMatchObject({
      title: 'Новый заголовок',
      text: 'Новый текст',
      processingStatus: 'new',
      processedAt: knownProcessedAt.toISOString(),
    });
    expect(textResponse.data?.updateSourceText.updatedAt).not.toBe(knownUpdatedAt.toISOString());
    expect(new Date(textResponse.data?.updateSourceText.updatedAt ?? 0).getTime()).toBeGreaterThan(
      knownUpdatedAt.getTime(),
    );
  });

  it('archives a source without changing updatedAt and hides it from queries', async () => {
    const source = await createSource();

    const archived = await testApp.graphql<ArchiveSourceData>(
      ARCHIVE_SOURCE_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(archived.errors).toBeUndefined();
    expect(archived.data?.archiveSource).toBe(true);

    const byId = await testApp.graphql<SourceDataResult>(
      SOURCE_QUERY,
      { id: source.id },
      userToken,
    );

    expect(byId.errors).toBeUndefined();
    expect(byId.data?.source).toBeNull();

    const listed = await testApp.graphql<SourcesData>(SOURCES_QUERY, {}, userToken);

    expect(listed.errors).toBeUndefined();
    expect(listed.data?.sources).toEqual([]);

    const document = await testApp.app.mongo.db
      .collection<{ readonly isArchived: boolean; readonly updatedAt: Date }>('sources')
      .findOne({ _id: new ObjectId(source.id) });

    expect(document?.isArchived).toBe(true);
    expect(document?.updatedAt.toISOString()).toBe(source.updatedAt);
  });

  it('starts processing, creates an extraction task and publishes the indicator event', async () => {
    const source = await createSource();
    const db = testApp.app.mongo.db;
    const subscription = await testApp.subscribe<{ activeTasksChanged: boolean }>(
      ACTIVE_TASKS_SUBSCRIPTION,
      userToken,
    );

    try {
      await subscription.ready();

      const started = await testApp.graphql<StartProcessingData>(
        START_PROCESSING_MUTATION,
        { id: source.id },
        userToken,
      );

      expect(started.errors).toBeUndefined();
      expect(started.data?.startSourceProcessing).toMatchObject({
        processingStatus: 'processing',
        processedAt: null,
        updatedAt: source.updatedAt,
      });

      const startedEvent = await subscription.next();

      expect(startedEvent.data?.activeTasksChanged).toBe(true);
    } finally {
      await subscription.close();
    }

    const tasks = db.collection<StoredExtractTask>('tasks');
    const storedTasks = await tasks.find({}).toArray();

    expect(storedTasks).toHaveLength(1);

    const task = storedTasks[0];

    if (task === undefined) {
      throw new Error('Extraction task was not created');
    }

    expect(task.kind).toBe('statements_extract');
    expect(task.sourceId.toHexString()).toBe(source.id);
    expect(task.updatedAt.toISOString()).toBe(source.updatedAt);
    expect(task.done).toBe(false);
    expect(task.error).toBeNull();
    expect(task.errorKind).toBeNull();
    expect(task.usage).toBeNull();
    expect(task.createdAt).toBeInstanceOf(Date);

    const repeated = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(repeated.data?.startSourceProcessing).toBeNull();
    expect(repeated.errors?.[0]?.extensions?.code).toBe('CONFLICT');
    await expect(tasks.countDocuments({})).resolves.toBe(1);
  });

  it('rolls back source status and removes the task when publication is not acknowledged', async () => {
    const source = await createSource();
    const db = testApp.app.mongo.db;
    const processedAt = new Date('2026-01-02T00:00:00.000Z');

    await db
      .collection('sources')
      .updateOne({ _id: new ObjectId(source.id) }, { $set: { processedAt } });

    const publishSpy = vi
      .spyOn(testApp.app.nats.jetstream, 'publish')
      .mockRejectedValueOnce(new Error('PubAck timeout'));

    try {
      const response = await testApp.graphql<StartProcessingData>(
        START_PROCESSING_MUTATION,
        { id: source.id },
        userToken,
      );

      expect(response.data?.startSourceProcessing).toBeNull();
      expect(response.errors?.[0]?.message).toContain('PubAck timeout');
    } finally {
      publishSpy.mockRestore();
    }

    const document = await db
      .collection<{
        readonly processingStatus: string;
        readonly processedAt: Date | null;
      }>('sources')
      .findOne({ _id: new ObjectId(source.id) });

    expect(document?.processingStatus).toBe('new');
    expect(document?.processedAt?.toISOString()).toBe(processedAt.toISOString());
    await expect(db.collection<StoredExtractTask>('tasks').countDocuments({})).resolves.toBe(0);
  });

  it('does not start processing from the processed or legacy failed status', async () => {
    const source = await createSource();
    const collection = testApp.app.mongo.db.collection('sources');

    await collection.updateOne(
      { _id: new ObjectId(source.id) },
      { $set: { processingStatus: 'processed' } },
    );

    const processed = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(processed.data?.startSourceProcessing).toBeNull();
    expect(processed.errors?.[0]?.extensions?.code).toBe('CONFLICT');

    await collection.updateOne(
      { _id: new ObjectId(source.id) },
      { $set: { processingStatus: 'failed' } },
    );

    const failed = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(failed.data?.startSourceProcessing).toBeNull();
    expect(failed.errors?.[0]?.extensions?.code).toBe('CONFLICT');
  });

  it('terminates extraction and removes the source from researches on archive', async () => {
    const db = testApp.app.mongo.db;
    const source = await createSource();
    const otherSource = await createSource(userToken, {
      title: 'Другой источник',
      type: 'text',
      text: 'Другой текст',
    });
    const started = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(started.errors).toBeUndefined();

    const researchResponse = await testApp.graphql<CreateResearchData>(
      CREATE_RESEARCH_MUTATION,
      {},
      userToken,
    );
    const researchId = researchResponse.data?.createResearch.id;

    if (researchId === undefined) {
      throw new Error('Research was not created');
    }

    const now = new Date();
    const mainSourceId = new ObjectId(source.id);
    const otherSourceId = new ObjectId(otherSource.id);
    const statement1 = randomUUID();
    const statement2 = randomUUID();
    const statement3 = randomUUID();
    const statement4 = randomUUID();
    const pair1 = new ObjectId();
    const pair2 = new ObjectId();
    const pair3 = new ObjectId();
    const pair4 = new ObjectId();

    await db.collection<StoredStatementFixture>('statements').insertMany([
      {
        _id: statement1,
        sourceId: mainSourceId,
        researchId: null,
        authorId: null,
        text: 'Тезис 1',
        subtext: null,
        sourceSegments: [],
        order: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: statement2,
        sourceId: mainSourceId,
        researchId: null,
        authorId: null,
        text: 'Тезис 2',
        subtext: null,
        sourceSegments: [],
        order: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: statement3,
        sourceId: otherSourceId,
        researchId: null,
        authorId: null,
        text: 'Тезис 3',
        subtext: null,
        sourceSegments: [],
        order: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: statement4,
        sourceId: otherSourceId,
        researchId: null,
        authorId: null,
        text: 'Тезис 4',
        subtext: null,
        sourceSegments: [],
        order: 2,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const researchObjectId = new ObjectId(researchId);
    const oldUpdatedAt = new Date('2026-01-01T00:00:00.000Z');

    await db.collection('statementsPairs').insertMany([
      {
        _id: pair1,
        researchId: researchObjectId,
        type: 'contradiction',
        statement1Id: statement1,
        statement2Id: statement3,
        explanation: null,
        pinOrder: 1,
        note: null,
        createdAt: now,
      },
      {
        _id: pair2,
        researchId: researchObjectId,
        type: 'contradiction',
        statement1Id: statement3,
        statement2Id: statement1,
        explanation: null,
        pinOrder: 1,
        note: null,
        createdAt: now,
      },
      {
        _id: pair3,
        researchId: researchObjectId,
        type: 'contradiction',
        statement1Id: statement3,
        statement2Id: statement2,
        explanation: null,
        pinOrder: 2,
        note: null,
        createdAt: now,
      },
      {
        _id: pair4,
        researchId: researchObjectId,
        type: 'contradiction',
        statement1Id: statement3,
        statement2Id: statement4,
        explanation: null,
        pinOrder: 3,
        note: null,
        createdAt: now,
      },
    ]);

    await db.collection('researches').updateOne(
      { _id: researchObjectId },
      {
        $set: {
          sourceIds: [mainSourceId, otherSourceId],
          pinnedStatementIds: [statement1, statement3],
          pinnedStatementsByType: {
            contradiction: [statement1, statement3],
            doubleStandard: [],
          },
          selectedPairIds: [pair1, pair4],
          updatedAt: oldUpdatedAt,
        },
      },
    );

    await testApp.app.qdrant.client.upsert(testApp.app.qdrant.collection, {
      wait: true,
      points: [
        {
          id: statement1,
          vector: Array.from({ length: testApp.app.qdrant.dimension }, () => 0.1),
          payload: { sourceId: source.id, researchId: null, authorId: null },
        },
      ],
    });

    const archived = await testApp.graphql<ArchiveSourceData>(
      ARCHIVE_SOURCE_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(archived.errors).toBeUndefined();
    expect(archived.data?.archiveSource).toBe(true);

    const sourceDocument = await db
      .collection<{
        readonly isArchived: boolean;
        readonly processingStatus: string;
      }>('sources')
      .findOne({ _id: mainSourceId });
    const task = await db
      .collection<StoredExtractTask>('tasks')
      .findOne({ kind: 'statements_extract', sourceId: mainSourceId });
    const remainingStatements = await db
      .collection('statements')
      .find({ sourceId: mainSourceId })
      .toArray();
    const remainingPairs = await db
      .collection<{ readonly _id: ObjectId; readonly pinOrder: number | null }>('statementsPairs')
      .find({ researchId: researchObjectId })
      .toArray();
    const research = await db
      .collection<{
        readonly sourceIds: ReadonlyArray<ObjectId>;
        readonly pinnedStatementIds: ReadonlyArray<string>;
        readonly pinnedStatementsByType: {
          readonly contradiction: ReadonlyArray<string>;
          readonly doubleStandard: ReadonlyArray<string>;
        };
        readonly selectedPairIds: ReadonlyArray<ObjectId>;
        readonly updatedAt: Date;
      }>('researches')
      .findOne({ _id: researchObjectId });
    const points = await testApp.app.qdrant.client.retrieve(testApp.app.qdrant.collection, {
      ids: [statement1],
      with_payload: false,
      with_vector: false,
    });

    expect(sourceDocument?.isArchived).toBe(true);
    expect(sourceDocument?.processingStatus).toBe('processed');
    expect(task?.done).toBe(true);
    expect(task?.errorKind).toBe('terminated');
    expect(task?.error).toContain('архивац');
    expect(remainingStatements).toEqual([]);
    expect(remainingPairs).toHaveLength(1);
    expect(remainingPairs[0]?._id.toHexString()).toBe(pair4.toHexString());
    expect(remainingPairs[0]?.pinOrder).toBe(1);
    expect(research?.sourceIds.map((id) => id.toHexString())).toEqual([otherSource.id]);
    expect(research?.pinnedStatementIds).toEqual([statement3]);
    expect(research?.pinnedStatementsByType).toEqual({
      contradiction: [statement3],
      doubleStandard: [],
    });
    expect(research?.selectedPairIds.map((id) => id.toHexString())).toEqual([pair4.toHexString()]);
    expect(research?.updatedAt.getTime()).toBeGreaterThan(oldUpdatedAt.getTime());
    expect(points).toEqual([]);

    const archivedAgain = await testApp.graphql<ArchiveSourceData>(
      ARCHIVE_SOURCE_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(archivedAgain.errors).toBeUndefined();
    expect(archivedAgain.data?.archiveSource).toBe(true);
    await expect(
      db.collection('statements').countDocuments({ sourceId: mainSourceId }),
    ).resolves.toBe(0);
  });

  it('rejects text updates while processing is running', async () => {
    const source = await createSource();

    await testApp.app.mongo.db
      .collection('sources')
      .updateOne({ _id: new ObjectId(source.id) }, { $set: { processingStatus: 'processing' } });

    const response = await testApp.graphql<UpdateSourceTextData>(
      UPDATE_SOURCE_TEXT_MUTATION,
      { id: source.id, text: 'Новый текст' },
      userToken,
    );

    expect(response.data?.updateSourceText).toBeNull();
    expect(response.errors?.[0]?.extensions?.code).toBe('CONFLICT');
  });

  it('lists only accessible non-archived sources sorted by updatedAt then createdAt', async () => {
    const first = await createSource(userToken, {
      title: 'Первый',
      type: 'text',
      text: 'Текст 1',
    });
    const second = await createSource(userToken, {
      title: 'Второй',
      type: 'text',
      text: 'Текст 2',
    });
    const third = await createSource(userToken, {
      title: 'Третий',
      type: 'text',
      text: 'Текст 3',
    });
    const foreign = await createSource(otherUserToken, {
      title: 'Чужой',
      type: 'text',
      text: 'Текст 4',
    });

    const collection = testApp.app.mongo.db.collection('sources');

    await collection.updateOne(
      { _id: new ObjectId(first.id) },
      {
        $set: {
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      },
    );
    await collection.updateOne(
      { _id: new ObjectId(second.id) },
      {
        $set: {
          updatedAt: new Date('2026-01-03T00:00:00.000Z'),
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        },
      },
    );
    await collection.updateOne(
      { _id: new ObjectId(third.id) },
      {
        $set: {
          updatedAt: new Date('2026-01-03T00:00:00.000Z'),
          createdAt: new Date('2026-01-04T00:00:00.000Z'),
        },
      },
    );

    const mine = await testApp.graphql<SourcesData>(SOURCES_QUERY, {}, userToken);

    expect(mine.errors).toBeUndefined();
    expect(mine.data?.sources.map((source) => source.id)).toEqual([third.id, second.id, first.id]);

    const otherUser = await testApp.graphql<SourcesData>(SOURCES_QUERY, {}, otherUserToken);

    expect(otherUser.data?.sources.map((source) => source.id)).toEqual([foreign.id]);

    const admin = await testApp.graphql<SourcesData>(SOURCES_QUERY, {}, adminToken);

    expect(admin.data?.sources).toHaveLength(4);
  });

  it('does not expose foreign sources to a user but exposes them to an admin', async () => {
    const source = await createSource();

    const foreignSource = await testApp.graphql<SourceDataResult>(
      SOURCE_QUERY,
      { id: source.id },
      otherUserToken,
    );

    expect(foreignSource.errors).toBeUndefined();
    expect(foreignSource.data?.source).toBeNull();

    const foreignTitleUpdate = await testApp.graphql<UpdateSourceData>(
      UPDATE_SOURCE_TITLE_MUTATION,
      { id: source.id, title: 'Взлом' },
      otherUserToken,
    );

    expect(foreignTitleUpdate.data?.updateSourceTitle).toBeNull();
    expect(foreignTitleUpdate.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');

    const adminSource = await testApp.graphql<SourceDataResult>(
      SOURCE_QUERY,
      { id: source.id },
      adminToken,
    );

    expect(adminSource.errors).toBeUndefined();
    expect(adminSource.data?.source?.id).toBe(source.id);
  });

  it('returns VALIDATION_ERROR for invalid input', async () => {
    const response = await testApp.graphql<CreateSourceData>(
      CREATE_SOURCE_MUTATION,
      { title: ' ', type: 'text', text: 'Текст' },
      userToken,
    );

    expect(response.data?.createSource).toBeNull();
    expect(response.errors?.[0]?.extensions?.code).toBe('VALIDATION_ERROR');
  });
});
