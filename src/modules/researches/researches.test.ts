import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';

interface SeedStatementDocument {
  readonly _id: string;
  readonly sourceId: ObjectId | null;
  readonly researchId: ObjectId | null;
  readonly authorId: ObjectId | null;
  readonly text: string;
  readonly subtext: string | null;
  readonly sourceSegments: ReadonlyArray<string>;
  readonly order: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface SeedPairDocument {
  readonly _id: ObjectId;
  readonly researchId: ObjectId;
  readonly type: string;
  readonly statement1Id: string;
  readonly statement2Id: string;
  readonly explanation: string | null;
  readonly pinOrder: number | null;
  readonly note: string | null;
  readonly createdAt: Date;
}

interface ResearchSourceData {
  readonly id: string;
  readonly title: string;
  readonly type: string;
}

interface AnalysisStatusData {
  readonly statementId: string;
  readonly type: string;
  readonly hasPairs: boolean;
  readonly taskDone: boolean;
}

interface TaskData {
  readonly id: string;
  readonly kind: string;
  readonly researchId: string;
  readonly type: string;
  readonly sensitivity: number;
  readonly statements: ReadonlyArray<{
    readonly statementId: string;
    readonly done: boolean;
    readonly error: string | null;
  }>;
  readonly done: boolean;
  readonly error: string | null;
  readonly errorKind: string | null;
  readonly estimate: { readonly inputTokens: number; readonly outputTokens: number };
  readonly usage: {
    readonly inputTokens: number;
    readonly cachedInputTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
  };
  readonly createdAt: string;
}

interface ResearchData {
  readonly id: string;
  readonly title: string;
  readonly sources: ReadonlyArray<ResearchSourceData>;
  readonly pinnedStatementIds: ReadonlyArray<string>;
  readonly pinnedStatementsByType: {
    readonly contradiction: ReadonlyArray<string>;
    readonly doubleStandard: ReadonlyArray<string>;
  };
  readonly selectedPairIds: ReadonlyArray<string>;
  readonly searchHistory: ReadonlyArray<{ readonly query: string; readonly sensitivity: number }>;
  readonly statementsTotal: number;
  readonly analysisStatus: ReadonlyArray<AnalysisStatusData>;
  readonly tasks: ReadonlyArray<TaskData>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface SearchItemData {
  readonly id: string;
  readonly text: string;
  readonly sourceId: string | null;
  readonly researchId: string | null;
  readonly order: number;
  readonly score: number | null;
}

interface SearchResultData {
  readonly items: ReadonlyArray<SearchItemData>;
  readonly total: number;
}

interface StatementData {
  readonly id: string;
  readonly sourceId: string | null;
  readonly researchId: string | null;
  readonly text: string;
  readonly order: number;
}

interface SourceIdData {
  readonly createSource: { readonly id: string };
}

interface ResearchMutationData {
  readonly createResearch: ResearchData;
}

interface ResearchDataWrapper {
  readonly research: ResearchData | null;
}

interface ResearchesData {
  readonly researches: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}

interface SearchResearchStatementsData {
  readonly searchResearchStatements: SearchResultData;
}

interface CreateResearchStatementData {
  readonly createResearchStatement: StatementData;
}

const RESEARCH_FIELDS = `
  id
  title
  sources { id title type }
  pinnedStatementIds
  pinnedStatementsByType { contradiction doubleStandard }
  selectedPairIds
  searchHistory { query sensitivity }
  statementsTotal
  analysisStatus { statementId type hasPairs taskDone }
  tasks {
    id
    kind
    researchId
    type
    sensitivity
    statements { statementId done error }
    done
    error
    errorKind
    estimate { inputTokens outputTokens }
    usage { inputTokens cachedInputTokens outputTokens reasoningTokens }
    createdAt
  }
  createdAt
  updatedAt
`;

const CREATE_RESEARCH_MUTATION = `
  mutation CreateResearch {
    createResearch { ${RESEARCH_FIELDS} }
  }
`;

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($title: String!, $type: SourceType!, $text: String!) {
    createSource(title: $title, type: $type, text: $text) { id }
  }
`;

const RESEARCH_QUERY = `
  query Research($id: ID!) {
    research(id: $id) { ${RESEARCH_FIELDS} }
  }
`;

const RESEARCHES_QUERY = `
  query Researches { researches { id title } }
`;

const UPDATE_TITLE_MUTATION = `
  mutation UpdateResearchTitle($id: ID!, $title: String!) {
    updateResearchTitle(id: $id, title: $title) { ${RESEARCH_FIELDS} }
  }
`;

const ADD_SOURCE_MUTATION = `
  mutation AddResearchSource($researchId: ID!, $sourceId: ID!) {
    addResearchSource(researchId: $researchId, sourceId: $sourceId) { ${RESEARCH_FIELDS} }
  }
`;

const REMOVE_SOURCE_MUTATION = `
  mutation RemoveResearchSource($researchId: ID!, $sourceId: ID!) {
    removeResearchSource(researchId: $researchId, sourceId: $sourceId) { ${RESEARCH_FIELDS} }
  }
`;

const PIN_STATEMENT_MUTATION = `
  mutation PinStatement($researchId: ID!, $statementId: ID!, $type: PairType) {
    pinStatement(researchId: $researchId, statementId: $statementId, type: $type) {
      ${RESEARCH_FIELDS}
    }
  }
`;

const UNPIN_STATEMENT_MUTATION = `
  mutation UnpinStatement($researchId: ID!, $statementId: ID!, $type: PairType) {
    unpinStatement(researchId: $researchId, statementId: $statementId, type: $type) {
      ${RESEARCH_FIELDS}
    }
  }
`;

const REORDER_PINNED_MUTATION = `
  mutation ReorderPinnedStatements($researchId: ID!, $statementIds: [ID!]!, $type: PairType) {
    reorderPinnedStatements(researchId: $researchId, statementIds: $statementIds, type: $type) {
      ${RESEARCH_FIELDS}
    }
  }
`;

const REORDER_SOURCES_MUTATION = `
  mutation ReorderResearchSources($researchId: ID!, $sourceIds: [ID!]!) {
    reorderResearchSources(researchId: $researchId, sourceIds: $sourceIds) {
      ${RESEARCH_FIELDS}
    }
  }
`;

const ADD_HISTORY_MUTATION = `
  mutation AddResearchSearchHistory($researchId: ID!, $query: String!, $sensitivity: Int!) {
    addResearchSearchHistory(researchId: $researchId, query: $query, sensitivity: $sensitivity) {
      ${RESEARCH_FIELDS}
    }
  }
`;

const SET_SELECTED_PAIRS_MUTATION = `
  mutation SetSelectedPairs($researchId: ID!, $pairIds: [ID!]!) {
    setSelectedPairs(researchId: $researchId, pairIds: $pairIds) {
      ${RESEARCH_FIELDS}
    }
  }
`;

const CREATE_RESEARCH_STATEMENT_MUTATION = `
  mutation CreateResearchStatement($researchId: ID!, $text: String!) {
    createResearchStatement(researchId: $researchId, text: $text) {
      id
      sourceId
      researchId
      text
      order
    }
  }
`;

const SEARCH_RESEARCH_STATEMENTS_QUERY = `
  query SearchResearchStatements(
    $researchId: ID!
    $query: String
    $sensitivity: Int
    $pinned: Boolean
    $limit: Int
    $offset: Int
  ) {
    searchResearchStatements(
      researchId: $researchId
      query: $query
      sensitivity: $sensitivity
      pinned: $pinned
      limit: $limit
      offset: $offset
    ) {
      total
      items { id text sourceId researchId order score }
    }
  }
`;

describe('researches GraphQL module [integration]', () => {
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

    await Promise.all(
      ['researches', 'sources', 'statements', 'statementsPairs', 'tasks', 'authors'].map(
        (collection) => db.collection(collection).deleteMany({}),
      ),
    );
  });

  async function createResearch(token = userToken): Promise<ResearchData> {
    const response = await testApp.graphql<ResearchMutationData>(
      CREATE_RESEARCH_MUTATION,
      undefined,
      token,
    );

    const research = response.data?.createResearch;

    if (research === undefined) {
      throw new Error('Research was not created');
    }

    return research;
  }

  async function createSource(title = 'Источник'): Promise<string> {
    const response = await testApp.graphql<SourceIdData>(
      CREATE_SOURCE_MUTATION,
      { title, type: 'text', text: 'Текст источника' },
      userToken,
    );
    const source = response.data?.createSource;

    if (source === undefined) {
      throw new Error('Source was not created');
    }

    return source.id;
  }

  async function addSource(researchId: string, sourceId: string): Promise<ResearchData> {
    const response = await testApp.graphql<{ addResearchSource: ResearchData }>(
      ADD_SOURCE_MUTATION,
      { researchId, sourceId },
      userToken,
    );

    expect(response.errors).toBeUndefined();

    const research = response.data?.addResearchSource;

    if (research === undefined) {
      throw new Error('Source was not added');
    }

    return research;
  }

  async function seedStatement(input: {
    readonly text: string;
    readonly order: number;
    readonly sourceId?: string | null;
    readonly researchId?: string | null;
  }): Promise<string> {
    const id = randomUUID();
    const now = new Date();

    await testApp.app.mongo.db.collection<SeedStatementDocument>('statements').insertOne({
      _id: id,
      sourceId:
        input.sourceId === undefined || input.sourceId === null
          ? null
          : new ObjectId(input.sourceId),
      researchId:
        input.researchId === undefined || input.researchId === null
          ? null
          : new ObjectId(input.researchId),
      authorId: null,
      text: input.text,
      subtext: null,
      sourceSegments: [],
      order: input.order,
      createdAt: now,
      updatedAt: now,
    });

    return id;
  }

  async function seedPair(input: {
    readonly researchId: string;
    readonly type: 'contradiction' | 'double_standard' | 'time_shift';
    readonly statement1Id: string;
    readonly statement2Id: string;
    readonly pinOrder?: number | null;
  }): Promise<string> {
    const id = new ObjectId();

    await testApp.app.mongo.db.collection<SeedPairDocument>('statementsPairs').insertOne({
      _id: id,
      researchId: new ObjectId(input.researchId),
      type: input.type,
      statement1Id: input.statement1Id,
      statement2Id: input.statement2Id,
      explanation: null,
      pinOrder: input.pinOrder ?? null,
      note: null,
      createdAt: new Date(),
    });

    return id.toHexString();
  }

  it('creates researches with sequential titles per user and lists own researches', async () => {
    const first = await createResearch();
    const second = await createResearch();
    const foreign = await createResearch(otherUserToken);

    expect(first.title).toBe('Исследование 1');
    expect(second.title).toBe('Исследование 2');
    expect(foreign.title).toBe('Исследование 1');

    const response = await testApp.graphql<ResearchesData>(RESEARCHES_QUERY, undefined, userToken);

    expect(response.errors).toBeUndefined();
    expect(response.data?.researches.map((research) => research.id)).toEqual([second.id, first.id]);

    const adminResponse = await testApp.graphql<ResearchesData>(
      RESEARCHES_QUERY,
      undefined,
      adminToken,
    );

    expect(adminResponse.data?.researches).toHaveLength(3);
  });

  it('hides foreign researches from a user and allows an admin to read them', async () => {
    const research = await createResearch();
    const updated = await testApp.graphql<typeof research>(
      UPDATE_TITLE_MUTATION,
      { id: research.id, title: 'Новое название' },
      userToken,
    );

    expect(updated.errors).toBeUndefined();

    const foreignResponse = await testApp.graphql<ResearchDataWrapper>(
      RESEARCH_QUERY,
      { id: research.id },
      otherUserToken,
    );

    expect(foreignResponse.errors).toBeUndefined();
    expect(foreignResponse.data?.research).toBeNull();

    const foreignMutation = await testApp.graphql<{ updateResearchTitle: ResearchData | null }>(
      UPDATE_TITLE_MUTATION,
      { id: research.id, title: 'Взлом' },
      otherUserToken,
    );

    expect(foreignMutation.data?.updateResearchTitle).toBeNull();
    expect(foreignMutation.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');

    const adminResponse = await testApp.graphql<ResearchDataWrapper>(
      RESEARCH_QUERY,
      { id: research.id },
      adminToken,
    );

    expect(adminResponse.errors).toBeUndefined();
    expect(adminResponse.data?.research?.title).toBe('Новое название');
  });

  it('adds and reorders sources, ignoring repeated and unknown identifiers', async () => {
    const research = await createResearch();
    const firstSource = await createSource('Первый');
    const secondSource = await createSource('Второй');

    await addSource(research.id, firstSource);
    const withBoth = await addSource(research.id, secondSource);
    const repeated = await addSource(research.id, secondSource);

    expect(withBoth.sources.map((source) => source.id)).toEqual([firstSource, secondSource]);
    expect(repeated.sources.map((source) => source.id)).toEqual([firstSource, secondSource]);

    const reordered = await testApp.graphql<{ reorderResearchSources: ResearchData }>(
      REORDER_SOURCES_MUTATION,
      {
        researchId: research.id,
        sourceIds: [secondSource, new ObjectId().toHexString(), firstSource],
      },
      userToken,
    );

    expect(reordered.errors).toBeUndefined();
    expect(reordered.data?.reorderResearchSources.sources.map((source) => source.id)).toEqual([
      secondSource,
      firstSource,
    ]);
  });

  it('removes a source with its pins, selected pairs and renumbers remaining pinOrder values', async () => {
    const research = await createResearch();
    const keptSource = await createSource('Оставляем');
    const removedSource = await createSource('Удаляем');

    await addSource(research.id, keptSource);
    await addSource(research.id, removedSource);

    const keptFirst = await seedStatement({
      text: 'Первый тезис',
      order: 1,
      sourceId: keptSource,
    });
    const keptSecond = await seedStatement({
      text: 'Второй тезис',
      order: 2,
      sourceId: keptSource,
    });
    const removedStatement = await seedStatement({
      text: 'Удаляемый тезис',
      order: 1,
      sourceId: removedSource,
    });

    const removedPair = await seedPair({
      researchId: research.id,
      type: 'contradiction',
      statement1Id: keptFirst,
      statement2Id: removedStatement,
      pinOrder: 1,
    });
    const keptPair = await seedPair({
      researchId: research.id,
      type: 'contradiction',
      statement1Id: keptFirst,
      statement2Id: keptSecond,
      pinOrder: 2,
    });
    await seedPair({
      researchId: research.id,
      type: 'contradiction',
      statement1Id: removedStatement,
      statement2Id: keptFirst,
      pinOrder: 1,
    });

    await testApp.graphql(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: keptFirst, type: 'CONTRADICTION' },
      userToken,
    );
    await testApp.graphql(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: removedStatement, type: 'CONTRADICTION' },
      userToken,
    );
    await testApp.graphql(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: removedStatement },
      userToken,
    );
    await testApp.graphql(
      SET_SELECTED_PAIRS_MUTATION,
      { researchId: research.id, pairIds: [removedPair, keptPair] },
      userToken,
    );

    const response = await testApp.graphql<{ removeResearchSource: ResearchData }>(
      REMOVE_SOURCE_MUTATION,
      { researchId: research.id, sourceId: removedSource },
      userToken,
    );

    expect(response.errors).toBeUndefined();

    const updated = response.data?.removeResearchSource;

    expect(updated?.sources.map((source) => source.id)).toEqual([keptSource]);
    expect(updated?.pinnedStatementIds).toEqual([]);
    expect(updated?.pinnedStatementsByType.contradiction).toEqual([keptFirst]);
    expect(updated?.selectedPairIds).toEqual([keptPair]);

    const pairs = await testApp.app.mongo.db
      .collection<SeedPairDocument>('statementsPairs')
      .find({ researchId: new ObjectId(research.id) })
      .toArray();

    expect(pairs).toHaveLength(1);
    expect(pairs[0]?._id.toHexString()).toBe(keptPair);
    expect(pairs[0]?.pinOrder).toBe(1);
  });

  it('pins, unpins and reorders statements of the search and result panels', async () => {
    const research = await createResearch();
    const source = await createSource();
    await addSource(research.id, source);

    const first = await seedStatement({ text: 'Первый', order: 1, sourceId: source });
    const second = await seedStatement({ text: 'Второй', order: 2, sourceId: source });
    const third = await seedStatement({ text: 'Третий', order: 3, sourceId: source });

    await seedPair({
      researchId: research.id,
      type: 'contradiction',
      statement1Id: first,
      statement2Id: second,
    });

    await testApp.graphql(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: first },
      userToken,
    );
    const pinnedSecond = await testApp.graphql<{ pinStatement: ResearchData }>(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: second },
      userToken,
    );

    expect(pinnedSecond.data?.pinStatement.pinnedStatementIds).toEqual([first, second]);

    const reordered = await testApp.graphql<{ reorderPinnedStatements: ResearchData }>(
      REORDER_PINNED_MUTATION,
      {
        researchId: research.id,
        statementIds: [second, randomUUID(), first, second],
      },
      userToken,
    );

    expect(reordered.data?.reorderPinnedStatements.pinnedStatementIds).toEqual([second, first]);

    const typed = await testApp.graphql<{ pinStatement: ResearchData }>(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: first, type: 'CONTRADICTION' },
      userToken,
    );

    expect(typed.data?.pinStatement.pinnedStatementsByType.contradiction).toEqual([first]);

    const timeShift = await testApp.graphql<{ pinStatement: ResearchData | null }>(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: first, type: 'TIME_SHIFT' },
      userToken,
    );

    expect(timeShift.data?.pinStatement).toBeNull();
    expect(timeShift.errors?.[0]?.extensions?.code).toBe('CONFLICT');

    const withoutPairs = await testApp.graphql<{ pinStatement: ResearchData | null }>(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: third, type: 'DOUBLE_STANDARD' },
      userToken,
    );

    expect(withoutPairs.data?.pinStatement).toBeNull();
    expect(withoutPairs.errors?.[0]?.extensions?.code).toBe('CONFLICT');

    const unpinned = await testApp.graphql<{ unpinStatement: ResearchData }>(
      UNPIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: second },
      userToken,
    );

    expect(unpinned.data?.unpinStatement.pinnedStatementIds).toEqual([first]);
  });

  it('orders statements for empty queries, filters pinned ones and paginates', async () => {
    const research = await createResearch();
    const firstSource = await createSource('A');
    const secondSource = await createSource('B');
    await addSource(research.id, firstSource);
    await addSource(research.id, secondSource);

    const firstSourceSecond = await seedStatement({
      text: 'A-2',
      order: 2,
      sourceId: firstSource,
    });
    const secondSourceFirst = await seedStatement({
      text: 'B-1',
      order: 1,
      sourceId: secondSource,
    });
    const firstSourceFirst = await seedStatement({
      text: 'A-1',
      order: 1,
      sourceId: firstSource,
    });
    const researchSecond = await seedStatement({
      text: 'R-2',
      order: 2,
      researchId: research.id,
    });
    const researchFirst = await seedStatement({
      text: 'R-1',
      order: 1,
      researchId: research.id,
    });

    await testApp.graphql(
      PIN_STATEMENT_MUTATION,
      { researchId: research.id, statementId: firstSourceSecond },
      userToken,
    );

    const unpinned = await testApp.graphql<SearchResearchStatementsData>(
      SEARCH_RESEARCH_STATEMENTS_QUERY,
      { researchId: research.id, pinned: false },
      userToken,
    );

    expect(unpinned.errors).toBeUndefined();
    expect(unpinned.data?.searchResearchStatements.items.map((item) => item.id)).toEqual([
      firstSourceFirst,
      secondSourceFirst,
      researchFirst,
      researchSecond,
    ]);
    expect(unpinned.data?.searchResearchStatements.total).toBe(4);

    const pinned = await testApp.graphql<SearchResearchStatementsData>(
      SEARCH_RESEARCH_STATEMENTS_QUERY,
      { researchId: research.id, pinned: true },
      userToken,
    );

    expect(pinned.data?.searchResearchStatements.items.map((item) => item.id)).toEqual([
      firstSourceSecond,
    ]);
    expect(pinned.data?.searchResearchStatements.items[0]?.score).toBeNull();

    const paginated = await testApp.graphql<SearchResearchStatementsData>(
      SEARCH_RESEARCH_STATEMENTS_QUERY,
      { researchId: research.id, pinned: false, limit: 2, offset: 2 },
      userToken,
    );

    expect(paginated.data?.searchResearchStatements.total).toBe(4);
    expect(paginated.data?.searchResearchStatements.items.map((item) => item.id)).toEqual([
      researchFirst,
      researchSecond,
    ]);
  });

  it('creates a research statement with the next order and indexes it', async () => {
    const research = await createResearch();
    const seeded = await seedStatement({
      text: 'Существующий тезис исследования',
      order: 4,
      researchId: research.id,
    });

    const before = await testApp.graphql<ResearchDataWrapper>(
      RESEARCH_QUERY,
      { id: research.id },
      userToken,
    );

    expect(before.data?.research?.statementsTotal).toBe(1);

    const response = await testApp.graphql<CreateResearchStatementData>(
      CREATE_RESEARCH_STATEMENT_MUTATION,
      { researchId: research.id, text: 'Новый тезис пользователя' },
      userToken,
    );

    expect(response.errors).toBeUndefined();

    const statement = response.data?.createResearchStatement;

    expect(statement).toMatchObject({
      sourceId: null,
      researchId: research.id,
      text: 'Новый тезис пользователя',
      order: 5,
    });
    expect(statement?.id).not.toBe(seeded);

    const after = await testApp.graphql<ResearchDataWrapper>(
      RESEARCH_QUERY,
      { id: research.id },
      userToken,
    );

    expect(after.data?.research?.statementsTotal).toBe(2);
  });

  it('finds research statements by a semantic query through real embeddings and Qdrant', async () => {
    const research = await createResearch();
    const source = await createSource();
    await addSource(research.id, source);

    const first = await seedStatement({
      text: 'Кошка сидит на подоконнике',
      order: 1,
      sourceId: source,
    });
    const second = await seedStatement({
      text: 'Совершенно другой текст про экономику',
      order: 2,
      sourceId: source,
    });

    const [firstVector, secondVector] = await testApp.app.embeddings.embedMany([
      'Кошка сидит на подоконнике',
      'Совершенно другой текст про экономику',
    ]);

    if (firstVector === undefined || secondVector === undefined) {
      throw new Error('Embeddings gateway did not return vectors');
    }

    await testApp.app.qdrant.client.upsert(testApp.app.qdrant.collection, {
      wait: true,
      points: [
        {
          id: first,
          vector: firstVector,
          payload: { sourceId: source, researchId: null, authorId: null },
        },
        {
          id: second,
          vector: secondVector,
          payload: { sourceId: source, researchId: null, authorId: null },
        },
      ],
    });

    const response = await testApp.graphql<SearchResearchStatementsData>(
      SEARCH_RESEARCH_STATEMENTS_QUERY,
      {
        researchId: research.id,
        query: 'Кошка сидит на подоконнике',
        sensitivity: 10,
      },
      userToken,
    );

    expect(response.errors).toBeUndefined();
    expect(response.data?.searchResearchStatements.items[0]?.id).toBe(first);
    expect(response.data?.searchResearchStatements.items[0]?.score).not.toBeNull();
    expect(response.data?.searchResearchStatements.total).toBeGreaterThanOrEqual(1);
  });

  it('builds analysisStatus and tasks from pairs and completed tasks', async () => {
    const research = await createResearch();
    const source = await createSource();
    await addSource(research.id, source);

    const first = await seedStatement({ text: 'Первый', order: 1, sourceId: source });
    const second = await seedStatement({ text: 'Второй', order: 2, sourceId: source });
    const removed = await seedStatement({ text: 'Третий', order: 3, sourceId: source });

    await seedPair({
      researchId: research.id,
      type: 'contradiction',
      statement1Id: first,
      statement2Id: second,
    });

    const tasks = testApp.app.mongo.db.collection('tasks');

    await tasks.insertMany([
      {
        _id: new ObjectId(),
        kind: 'pairs_search',
        researchId: new ObjectId(research.id),
        type: 'contradiction',
        sensitivity: 50,
        statements: [{ statementId: first, done: true, error: null }],
        done: true,
        error: null,
        errorKind: null,
        estimate: { inputTokens: 10, outputTokens: 20 },
        usage: {
          inputTokens: 1,
          cachedInputTokens: 2,
          outputTokens: 3,
          reasoningTokens: 4,
        },
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        _id: new ObjectId(),
        kind: 'pairs_search',
        researchId: new ObjectId(research.id),
        type: 'time_shift',
        sensitivity: 50,
        statements: [{ statementId: second, done: true, error: null }],
        done: true,
        error: null,
        errorKind: null,
        estimate: { inputTokens: 30, outputTokens: 40 },
        usage: {
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
        },
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
      },
      {
        _id: new ObjectId(),
        kind: 'pairs_search',
        researchId: new ObjectId(research.id),
        type: 'double_standard',
        sensitivity: 50,
        statements: [{ statementId: removed, done: false, error: null }],
        done: false,
        error: null,
        errorKind: null,
        estimate: { inputTokens: 0, outputTokens: 0 },
        usage: {
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
        },
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
      },
      {
        _id: new ObjectId(),
        kind: 'statements_extract',
        sourceId: new ObjectId(source),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        done: true,
        error: null,
        errorKind: null,
        usage: null,
        createdAt: new Date('2026-01-04T00:00:00.000Z'),
      },
    ]);

    await testApp.app.mongo.db
      .collection<SeedStatementDocument>('statements')
      .deleteOne({ _id: removed });

    const response = await testApp.graphql<ResearchDataWrapper>(
      RESEARCH_QUERY,
      { id: research.id },
      userToken,
    );

    expect(response.errors).toBeUndefined();

    const result = response.data?.research;

    expect(result?.statementsTotal).toBe(2);
    expect(result?.tasks).toHaveLength(3);
    expect(result?.tasks.map((task) => task.type)).toEqual([
      'DOUBLE_STANDARD',
      'TIME_SHIFT',
      'CONTRADICTION',
    ]);
    expect(result?.tasks[0]).toMatchObject({
      kind: 'pairs_search',
      errorKind: null,
    });
    expect(result?.tasks[0]?.statements[0]?.error).toBeNull();
    expect(result?.tasks[0]?.estimate).toEqual({ inputTokens: 0, outputTokens: 0 });
    expect(result?.analysisStatus).toHaveLength(2);
    expect(result?.analysisStatus).toEqual(
      expect.arrayContaining([
        {
          statementId: first,
          type: 'CONTRADICTION',
          hasPairs: true,
          taskDone: true,
        },
        {
          statementId: second,
          type: 'TIME_SHIFT',
          hasPairs: false,
          taskDone: true,
        },
      ]),
    );
  });

  it('deduplicates and orders search history', async () => {
    const research = await createResearch();

    const first = await testApp.graphql<{ addResearchSearchHistory: ResearchData }>(
      ADD_HISTORY_MUTATION,
      { researchId: research.id, query: 'запрос', sensitivity: 50 },
      userToken,
    );

    expect(first.data?.addResearchSearchHistory.searchHistory).toEqual([
      { query: 'запрос', sensitivity: 50 },
    ]);

    const second = await testApp.graphql<{ addResearchSearchHistory: ResearchData }>(
      ADD_HISTORY_MUTATION,
      { researchId: research.id, query: 'другой', sensitivity: 40 },
      userToken,
    );

    expect(second.data?.addResearchSearchHistory.searchHistory).toEqual([
      { query: 'другой', sensitivity: 40 },
      { query: 'запрос', sensitivity: 50 },
    ]);

    const repeated = await testApp.graphql<{ addResearchSearchHistory: ResearchData }>(
      ADD_HISTORY_MUTATION,
      { researchId: research.id, query: 'запрос', sensitivity: 50 },
      userToken,
    );

    expect(repeated.data?.addResearchSearchHistory.searchHistory).toEqual([
      { query: 'запрос', sensitivity: 50 },
      { query: 'другой', sensitivity: 40 },
    ]);

    const invalid = await testApp.graphql<{ addResearchSearchHistory: ResearchData | null }>(
      ADD_HISTORY_MUTATION,
      { researchId: research.id, query: '   ', sensitivity: 50 },
      userToken,
    );

    expect(invalid.data?.addResearchSearchHistory).toBeNull();
    expect(invalid.errors?.[0]?.extensions?.code).toBe('VALIDATION_ERROR');
  });
});
