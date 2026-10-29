import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';

interface SourceData {
  readonly id: string;
  readonly title: string;
  readonly userId: string;
  readonly type: string;
  readonly authorId: string | null;
  readonly text: string;
  readonly processingStatus: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly processedAt: string | null;
  readonly isArchived: boolean;
}

interface SourcePageData {
  readonly sources: {
    readonly items: ReadonlyArray<SourceData>;
    readonly total: number;
    readonly limit: number;
    readonly offset: number;
  };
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
  readonly archiveSource: SourceData;
}

interface UnarchiveSourceData {
  readonly unarchiveSource: SourceData;
}

interface StartProcessingData {
  readonly startSourceProcessing: SourceData;
}

interface AuthorData {
  readonly id: string;
  readonly firstname: string;
  readonly lastname: string;
  readonly middlename: string | null;
  readonly description: string | null;
}

interface SourceWithAuthorData {
  readonly source: {
    readonly authorId: string | null;
    readonly author: AuthorData | null;
  } | null;
}

const SOURCE_FIELDS = `
  id
  title
  userId
  type
  authorId
  text
  processingStatus
  createdAt
  updatedAt
  processedAt
  isArchived
`;

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($input: CreateSourceInput!) {
    createSource(input: $input) {
      ${SOURCE_FIELDS}
    }
  }
`;

const UPDATE_SOURCE_TITLE_MUTATION = `
  mutation UpdateSourceTitle($input: UpdateSourceTitleInput!) {
    updateSourceTitle(input: $input) {
      ${SOURCE_FIELDS}
    }
  }
`;

const UPDATE_SOURCE_TEXT_MUTATION = `
  mutation UpdateSourceText($input: UpdateSourceTextInput!) {
    updateSourceText(input: $input) {
      ${SOURCE_FIELDS}
    }
  }
`;

const ARCHIVE_SOURCE_MUTATION = `
  mutation ArchiveSource($id: ID!) {
    archiveSource(id: $id) {
      ${SOURCE_FIELDS}
    }
  }
`;

const UNARCHIVE_SOURCE_MUTATION = `
  mutation UnarchiveSource($id: ID!) {
    unarchiveSource(id: $id) {
      ${SOURCE_FIELDS}
    }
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

const SOURCES_QUERY = `
  query Sources($isArchived: Boolean, $limit: Int, $offset: Int) {
    sources(isArchived: $isArchived, limit: $limit, offset: $offset) {
      items {
        ${SOURCE_FIELDS}
      }
      total
      limit
      offset
    }
  }
`;

const SOURCE_WITH_AUTHOR_QUERY = `
  query SourceWithAuthor($id: ID!) {
    source(id: $id) {
      authorId
      author {
        id
        firstname
        lastname
        middlename
        description
      }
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
    ]);
  });

  async function createSource(
    token: string = userToken,
    input: { readonly title: string; readonly type: string; readonly text: string } = {
      title: 'Заголовок',
      type: 'TEXT',
      text: 'Текст источника',
    },
  ): Promise<SourceData> {
    const response = await testApp.graphql<CreateSourceData>(
      CREATE_SOURCE_MUTATION,
      { input },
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
      type: 'TEXT',
      text: 'Текст источника',
    });

    expect(source).toMatchObject({
      title: 'Заголовок',
      userId: 'user-1',
      type: 'TEXT',
      authorId: null,
      text: 'Текст источника',
      processingStatus: 'NEW',
      processedAt: null,
      isArchived: false,
    });
    expect(source.createdAt).toBe(source.updatedAt);
    expect(new Date(source.createdAt).toISOString()).toBe(source.createdAt);
  });

  it('rejects unauthenticated and unauthorized access', async () => {
    const unauthenticated = await testApp.graphql<CreateSourceData>(CREATE_SOURCE_MUTATION, {
      input: { title: 'Заголовок', type: 'TEXT', text: 'Текст' },
    });

    expect(unauthenticated.data).toBeNull();
    expect(unauthenticated.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const forbidden = await testApp.graphql<CreateSourceData>(
      CREATE_SOURCE_MUTATION,
      { input: { title: 'Заголовок', type: 'TEXT', text: 'Текст' } },
      testApp.token('viewer-1', ['viewer']),
    );

    expect(forbidden.data).toBeNull();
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
      { input: { id: source.id, title: 'Новый заголовок' } },
      userToken,
    );

    expect(titleResponse.errors).toBeUndefined();
    expect(titleResponse.data?.updateSourceTitle).toMatchObject({
      title: 'Новый заголовок',
      processingStatus: 'PROCESSED',
      processedAt: knownProcessedAt.toISOString(),
      updatedAt: knownUpdatedAt.toISOString(),
    });

    const textResponse = await testApp.graphql<UpdateSourceTextData>(
      UPDATE_SOURCE_TEXT_MUTATION,
      { input: { id: source.id, text: 'Новый текст' } },
      userToken,
    );

    expect(textResponse.errors).toBeUndefined();
    expect(textResponse.data?.updateSourceText).toMatchObject({
      title: 'Новый заголовок',
      text: 'Новый текст',
      processingStatus: 'NEW',
      processedAt: knownProcessedAt.toISOString(),
    });
    expect(textResponse.data?.updateSourceText.updatedAt).not.toBe(knownUpdatedAt.toISOString());
    expect(new Date(textResponse.data?.updateSourceText.updatedAt ?? 0).getTime()).toBeGreaterThan(
      knownUpdatedAt.getTime(),
    );
  });

  it('archives and unarchives a source without changing updatedAt', async () => {
    const source = await createSource();

    const archived = await testApp.graphql<ArchiveSourceData>(
      ARCHIVE_SOURCE_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(archived.errors).toBeUndefined();
    expect(archived.data?.archiveSource).toMatchObject({
      isArchived: true,
      updatedAt: source.updatedAt,
    });

    const unarchived = await testApp.graphql<UnarchiveSourceData>(
      UNARCHIVE_SOURCE_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(unarchived.errors).toBeUndefined();
    expect(unarchived.data?.unarchiveSource).toMatchObject({
      isArchived: false,
      updatedAt: source.updatedAt,
    });
  });

  it('starts processing and rejects a concurrent run', async () => {
    const source = await createSource();
    const db = testApp.app.mongo.db;
    const processedAt = new Date('2026-01-02T00:00:00.000Z');

    const started = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(started.errors).toBeUndefined();
    expect(started.data?.startSourceProcessing).toMatchObject({
      processingStatus: 'PROCESSING',
      processedAt: null,
      updatedAt: source.updatedAt,
    });

    const repeated = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(repeated.data).toBeNull();
    expect(repeated.errors?.[0]?.extensions?.code).toBe('CONFLICT');

    await db
      .collection('sources')
      .updateOne(
        { _id: new ObjectId(source.id) },
        { $set: { processingStatus: 'processed', processedAt } },
      );

    const restarted = await testApp.graphql<StartProcessingData>(
      START_PROCESSING_MUTATION,
      { id: source.id },
      userToken,
    );

    expect(restarted.errors).toBeUndefined();
    expect(restarted.data?.startSourceProcessing).toMatchObject({
      processingStatus: 'PROCESSING',
      processedAt: null,
      updatedAt: source.updatedAt,
    });
  });

  it('lists only accessible sources with filtering and pagination', async () => {
    const first = await createSource(userToken, {
      title: 'Первый',
      type: 'TEXT',
      text: 'Текст 1',
    });
    await createSource(userToken, { title: 'Второй', type: 'TEXT', text: 'Текст 2' });
    await createSource(userToken, { title: 'Третий', type: 'TEXT', text: 'Текст 3' });
    await createSource(otherUserToken, { title: 'Чужой', type: 'TEXT', text: 'Текст 4' });

    await dbArchive(first.id);

    const active = await testApp.graphql<SourcePageData>(
      SOURCES_QUERY,
      { isArchived: false, limit: 1, offset: 0 },
      userToken,
    );

    expect(active.errors).toBeUndefined();
    expect(active.data?.sources.total).toBe(2);
    expect(active.data?.sources.items).toHaveLength(1);
    expect(active.data?.sources.limit).toBe(1);
    expect(active.data?.sources.offset).toBe(0);

    const archived = await testApp.graphql<SourcePageData>(
      SOURCES_QUERY,
      { isArchived: true },
      userToken,
    );

    expect(archived.data?.sources.total).toBe(1);
    expect(archived.data?.sources.items[0]?.id).toBe(first.id);

    const otherUser = await testApp.graphql<SourcePageData>(SOURCES_QUERY, {}, otherUserToken);

    expect(otherUser.data?.sources.total).toBe(1);

    const admin = await testApp.graphql<SourcePageData>(SOURCES_QUERY, { limit: 100 }, adminToken);

    expect(admin.data?.sources.total).toBe(4);
  });

  it('does not expose foreign sources to a user but exposes them to an admin', async () => {
    const source = await createSource();

    const foreignSource = await testApp.graphql<SourceDataResult>(
      SOURCE_QUERY,
      { id: source.id },
      otherUserToken,
    );

    expect(foreignSource.data?.source).toBeNull();
    expect(foreignSource.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');

    const foreignTitleUpdate = await testApp.graphql<UpdateSourceData>(
      UPDATE_SOURCE_TITLE_MUTATION,
      { input: { id: source.id, title: 'Взлом' } },
      otherUserToken,
    );

    expect(foreignTitleUpdate.data).toBeNull();
    expect(foreignTitleUpdate.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');

    const adminSource = await testApp.graphql<SourceDataResult>(
      SOURCE_QUERY,
      { id: source.id },
      adminToken,
    );

    expect(adminSource.errors).toBeUndefined();
    expect(adminSource.data?.source?.id).toBe(source.id);
  });

  it('resolves the author assigned through the queue', async () => {
    const source = await createSource();
    const db = testApp.app.mongo.db;
    const authorId = new ObjectId();

    await db.collection('authors').insertOne({
      _id: authorId,
      firstname: 'Иван',
      lastname: 'Иванов',
      middlename: 'Иванович',
      description: 'Политик',
    });
    await db
      .collection('sources')
      .updateOne({ _id: new ObjectId(source.id) }, { $set: { authorId } });

    const response = await testApp.graphql<SourceWithAuthorData>(
      SOURCE_WITH_AUTHOR_QUERY,
      { id: source.id },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.source).toEqual({
      authorId: authorId.toHexString(),
      author: {
        id: authorId.toHexString(),
        firstname: 'Иван',
        lastname: 'Иванов',
        middlename: 'Иванович',
        description: 'Политик',
      },
    });
  });

  it('returns VALIDATION_ERROR for invalid input', async () => {
    const response = await testApp.graphql<CreateSourceData>(
      CREATE_SOURCE_MUTATION,
      { input: { title: ' ', type: 'TEXT', text: 'Текст' } },
      userToken,
    );

    expect(response.data).toBeNull();
    expect(response.errors?.[0]?.extensions?.code).toBe('VALIDATION_ERROR');
  });

  async function dbArchive(id: string): Promise<void> {
    await testApp.app.mongo.db
      .collection('sources')
      .updateOne({ _id: new ObjectId(id) }, { $set: { isArchived: true } });
  }
});
