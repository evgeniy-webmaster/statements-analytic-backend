import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-support/app.js';
import { purgeStatementPairs } from './cleanup.js';

interface ResearchData {
  readonly id: string;
}

interface SourceData {
  readonly id: string;
}

interface CandidateData {
  readonly statement: { readonly id: string; readonly text: string };
  readonly score: number;
}

interface EstimateData {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

interface TaskData {
  readonly id: string;
  readonly kind: string;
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
}

interface PairData {
  readonly id: string;
  readonly statement1: { readonly id: string };
  readonly statement2: { readonly id: string };
  readonly explanation: string | null;
  readonly pinOrder: number | null;
  readonly note: string | null;
}

interface PairsData {
  readonly items: ReadonlyArray<PairData>;
  readonly total: number;
}

interface StatementsWithPairsData {
  readonly items: ReadonlyArray<{
    readonly statement: { readonly id: string };
    readonly pairsCount: number;
  }>;
  readonly total: number;
}

interface SeedStatementDocument {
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

interface SeedStatementInput {
  readonly sourceId: string;
  readonly text: string;
  readonly order: number;
}

const CREATE_RESEARCH_MUTATION = `
  mutation CreateResearch { createResearch { id } }
`;

const CREATE_SOURCE_MUTATION = `
  mutation CreateSource($title: String!, $type: SourceType!, $text: String!) {
    createSource(title: $title, type: $type, text: $text) { id }
  }
`;

const ADD_SOURCE_MUTATION = `
  mutation AddSource($researchId: ID!, $sourceId: ID!) {
    addResearchSource(researchId: $researchId, sourceId: $sourceId) { id }
  }
`;

const CANDIDATES_QUERY = `
  query Candidates($researchId: ID!, $statementId: ID!, $sensitivity: Int!) {
    statementCandidates(
      researchId: $researchId
      statementId: $statementId
      sensitivity: $sensitivity
    ) {
      statement { id text }
      score
    }
  }
`;

const ESTIMATE_QUERY = `
  query Estimate($researchId: ID!, $statementIds: [ID!]!, $type: PairType!, $sensitivity: Int!) {
    estimateAnalysis(
      researchId: $researchId
      statementIds: $statementIds
      type: $type
      sensitivity: $sensitivity
    ) { inputTokens outputTokens }
  }
`;

const START_SEARCH_MUTATION = `
  mutation StartSearch($researchId: ID!, $statementIds: [ID!]!, $type: PairType!, $sensitivity: Int!) {
    startPairSearch(
      researchId: $researchId
      statementIds: $statementIds
      type: $type
      sensitivity: $sensitivity
    ) {
      id
      kind
      type
      sensitivity
      statements { statementId done error }
      done
      error
      errorKind
      estimate { inputTokens outputTokens }
      usage { inputTokens cachedInputTokens outputTokens reasoningTokens }
    }
  }
`;

const RESEARCH_TASKS_QUERY = `
  query ResearchTasks($id: ID!) {
    research(id: $id) {
      tasks {
        id
        kind
        type
        sensitivity
        statements { statementId done error }
        done
        error
        errorKind
        estimate { inputTokens outputTokens }
        usage { inputTokens cachedInputTokens outputTokens reasoningTokens }
      }
    }
  }
`;

const ACTIVE_TASKS_QUERY = `
  query ActiveTasks {
    hasActiveTasks
  }
`;

const ACTIVE_TASKS_SUBSCRIPTION = `
  subscription ActiveTasksChanged {
    activeTasksChanged
  }
`;

const PAIRS_QUERY = `
  query Pairs($researchId: ID!, $statementId: ID!, $type: PairType!, $pinned: Boolean) {
    statementPairs(
      researchId: $researchId
      statementId: $statementId
      type: $type
      pinned: $pinned
    ) {
      total
      items {
        id
        statement1 { id }
        statement2 { id }
        explanation
        pinOrder
        note
      }
    }
  }
`;

const STATEMENTS_WITH_PAIRS_QUERY = `
  query StatementsWithPairs($researchId: ID!, $type: PairType!) {
    statementsWithPairs(researchId: $researchId, type: $type) {
      total
      items { statement { id } pairsCount }
    }
  }
`;

const PIN_PAIR_MUTATION = `
  mutation PinPair($pairId: ID!) {
    pinStatementPair(pairId: $pairId) { id pinOrder note }
  }
`;

const UNPIN_PAIR_MUTATION = `
  mutation UnpinPair($pairId: ID!) {
    unpinStatementPair(pairId: $pairId) { id pinOrder note }
  }
`;

const REORDER_PAIRS_MUTATION = `
  mutation ReorderPairs($researchId: ID!, $statementId: ID!, $type: PairType!, $pairIds: [ID!]!) {
    reorderPinnedPairs(
      researchId: $researchId
      statementId: $statementId
      type: $type
      pairIds: $pairIds
    ) { id pinOrder }
  }
`;

const UPDATE_NOTE_MUTATION = `
  mutation UpdateNote($pairId: ID!, $note: String) {
    updateStatementPairNote(pairId: $pairId, note: $note) { id note }
  }
`;

const WAIT_TIMEOUT_MS = 10_000;
const WAIT_STEP_MS = 50;

describe('pairs GraphQL module [integration]', () => {
  let testApp: TestApp;
  let userToken: string;
  let otherUserToken: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    userToken = testApp.token('user-1', ['user']);
    otherUserToken = testApp.token('user-2', ['user']);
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

  async function createResearch(token = userToken): Promise<string> {
    const response = await testApp.graphql<{ createResearch: ResearchData }>(
      CREATE_RESEARCH_MUTATION,
      undefined,
      token,
    );
    const research = response.data?.createResearch;

    if (research === undefined) {
      throw new Error('Research was not created');
    }

    return research.id;
  }

  async function createSource(): Promise<string> {
    const response = await testApp.graphql<{ createSource: SourceData }>(
      CREATE_SOURCE_MUTATION,
      { title: 'Источник', type: 'text', text: 'Текст' },
      userToken,
    );
    const source = response.data?.createSource;

    if (source === undefined) {
      throw new Error('Source was not created');
    }

    return source.id;
  }

  async function seedStatement(input: SeedStatementInput): Promise<string> {
    const id = randomUUID();
    const now = new Date();

    await testApp.app.mongo.db.collection<SeedStatementDocument>('statements').insertOne({
      _id: id,
      sourceId: new ObjectId(input.sourceId),
      researchId: null,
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
  }): Promise<string> {
    const id = new ObjectId();

    await testApp.app.mongo.db.collection('statementsPairs').insertOne({
      _id: id,
      researchId: new ObjectId(input.researchId),
      type: input.type,
      statement1Id: input.statement1Id,
      statement2Id: input.statement2Id,
      explanation: null,
      pinOrder: null,
      note: null,
      createdAt: new Date(),
    });

    return id.toHexString();
  }

  async function upsertVectors(
    ids: readonly string[],
    sourceId: string,
    researchId: string,
  ): Promise<void> {
    const dimension = testApp.app.qdrant.dimension;
    const vector = Array.from({ length: dimension }, (_, index) => (index === 0 ? 1 : 0));

    await testApp.app.qdrant.client.upsert(testApp.app.qdrant.collection, {
      wait: true,
      points: ids.map((id) => ({
        id,
        vector,
        payload: { sourceId, researchId, authorId: null },
      })),
    });
  }

  async function createResearchWithSource(): Promise<{
    readonly researchId: string;
    readonly sourceId: string;
  }> {
    const researchId = await createResearch();
    const sourceId = await createSource();

    const response = await testApp.graphql(
      ADD_SOURCE_MUTATION,
      { researchId, sourceId },
      userToken,
    );

    expect(response.errors).toBeUndefined();

    return { researchId, sourceId };
  }

  async function waitForPairs(
    researchId: string,
    statementId: string,
    type = 'CONTRADICTION',
    pinned: boolean | null = null,
  ): Promise<PairsData> {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const response = await testApp.graphql<{ statementPairs: PairsData }>(
        PAIRS_QUERY,
        { researchId, statementId, type, pinned },
        userToken,
      );

      if (
        response.data !== undefined &&
        response.data !== null &&
        response.data.statementPairs.total > 0
      ) {
        return response.data.statementPairs;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error('Pairs were not written in time');
  }

  async function waitForTask(researchId: string, taskId: string): Promise<TaskData> {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      const response = await testApp.graphql<{ research: { tasks: readonly TaskData[] } }>(
        RESEARCH_TASKS_QUERY,
        { id: researchId },
        userToken,
      );
      const task = response.data?.research.tasks.find((item) => item.id === taskId);

      if (task !== undefined && task.done) {
        return task;
      }

      await delay(WAIT_STEP_MS);
    }

    throw new Error('Task did not complete in time');
  }

  it('returns candidates except the source statement and estimates tokens', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'один два', order: 1 });
    const second = await seedStatement({ sourceId, text: 'три четыре пять', order: 2 });

    await upsertVectors([first, second], sourceId, researchId);

    const candidates = await testApp.graphql<{
      statementCandidates: ReadonlyArray<CandidateData>;
    }>(CANDIDATES_QUERY, { researchId, statementId: first, sensitivity: 50 }, userToken);

    expect(candidates.errors).toBeUndefined();
    expect(candidates.data?.statementCandidates.map((item) => item.statement.id)).toEqual([second]);
    expect(candidates.data?.statementCandidates[0]?.score).toBeGreaterThan(0.99);

    const estimate = await testApp.graphql<{ estimateAnalysis: EstimateData }>(
      ESTIMATE_QUERY,
      {
        researchId,
        statementIds: [first, second],
        type: 'CONTRADICTION',
        sensitivity: 50,
      },
      userToken,
    );

    expect(estimate.errors).toBeUndefined();
    expect(estimate.data?.estimateAnalysis).toEqual({
      inputTokens: 1_420,
      outputTokens: 1_200,
    });
  });

  it('starts a task, stores idempotent result usage and builds pair panels', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Исходный тезис', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Найденный тезис', order: 2 });

    await upsertVectors([first, second], sourceId, researchId);

    const started = await testApp.graphql<{ startPairSearch: TaskData }>(
      START_SEARCH_MUTATION,
      {
        researchId,
        statementIds: [first],
        type: 'CONTRADICTION',
        sensitivity: 50,
      },
      userToken,
    );

    expect(started.errors).toBeUndefined();

    const task = started.data?.startPairSearch;

    if (task === undefined) {
      throw new Error('Task was not started');
    }

    expect(task).toMatchObject({
      kind: 'pairs_search',
      type: 'CONTRADICTION',
      sensitivity: 50,
      done: false,
      error: null,
      errorKind: null,
      statements: [{ statementId: first, done: false, error: null }],
      usage: {
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
      },
    });

    await testApp.publishPairResult({
      taskId: task.id,
      statementId: first,
      pairs: [{ statement2Id: second, explanation: 'Противоречат друг другу' }],
      usage: {
        inputTokens: 10,
        cachedInputTokens: 20,
        outputTokens: 30,
        reasoningTokens: 40,
      },
      error: null,
    });

    const completed = await waitForTask(researchId, task.id);

    expect(completed.done).toBe(true);
    expect(completed.usage).toEqual({
      inputTokens: 10,
      cachedInputTokens: 20,
      outputTokens: 30,
      reasoningTokens: 40,
    });

    const pairs = await waitForPairs(researchId, first);

    expect(pairs.total).toBe(1);
    expect(pairs.items[0]).toMatchObject({
      statement1: { id: first },
      statement2: { id: second },
      explanation: 'Противоречат друг другу',
      pinOrder: null,
      note: null,
    });

    await testApp.app.nats.jetstream.publish(
      'pairs_search.results',
      JSON.stringify({
        taskId: task.id,
        statementId: first,
        pairs: [{ statement2Id: second, explanation: 'Повтор' }],
        usage: {
          inputTokens: 100,
          cachedInputTokens: 100,
          outputTokens: 100,
          reasoningTokens: 100,
        },
        error: null,
      }),
      { msgID: `retry:${task.id}:${first}` },
    );

    await delay(200);

    const afterRetry = await waitForTask(researchId, task.id);

    expect(afterRetry.usage).toEqual({
      inputTokens: 10,
      cachedInputTokens: 20,
      outputTokens: 30,
      reasoningTokens: 40,
    });

    const withPairs = await testApp.graphql<{
      statementsWithPairs: StatementsWithPairsData;
    }>(STATEMENTS_WITH_PAIRS_QUERY, { researchId, type: 'CONTRADICTION' }, userToken);

    expect(withPairs.errors).toBeUndefined();
    expect(withPairs.data?.statementsWithPairs.total).toBe(1);
    expect(withPairs.data?.statementsWithPairs.items[0]).toMatchObject({
      statement: { id: first },
      pairsCount: 1,
    });
  });

  it('drops pairs outside the candidate snapshot and stores result errors', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Первый', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Второй', order: 2 });
    const third = await seedStatement({ sourceId, text: 'Третий', order: 3 });

    await upsertVectors([first, second, third], sourceId, researchId);

    const started = await testApp.graphql<{ startPairSearch: TaskData }>(
      START_SEARCH_MUTATION,
      { researchId, statementIds: [first], type: 'DOUBLE_STANDARD', sensitivity: 50 },
      userToken,
    );
    const task = started.data?.startPairSearch;

    if (task === undefined) {
      throw new Error('Task was not started');
    }

    const candidate = await testApp.graphql<{ statementCandidates: ReadonlyArray<CandidateData> }>(
      CANDIDATES_QUERY,
      { researchId, statementId: first, sensitivity: 50 },
      userToken,
    );
    const candidateId = candidate.data?.statementCandidates[0]?.statement.id;

    if (candidateId === undefined) {
      throw new Error('Candidate was not found');
    }

    await testApp.publishPairResult({
      taskId: task.id,
      statementId: first,
      pairs: [
        { statement2Id: candidateId, explanation: null },
        { statement2Id: randomUUID(), explanation: 'Не кандидат' },
      ],
      usage: {
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
        reasoningTokens: 0,
      },
      error: null,
    });

    const afterResult = await waitForTask(researchId, task.id);
    const pairs = await testApp.graphql<{ statementPairs: PairsData }>(
      PAIRS_QUERY,
      { researchId, statementId: first, type: 'DOUBLE_STANDARD' },
      userToken,
    );

    expect(afterResult.done).toBe(true);
    expect(pairs.data?.statementPairs.total).toBe(1);

    const errorTask = await testApp.graphql<{ startPairSearch: TaskData }>(
      START_SEARCH_MUTATION,
      { researchId, statementIds: [second], type: 'DOUBLE_STANDARD', sensitivity: 50 },
      userToken,
    );
    const failedTask = errorTask.data?.startPairSearch;

    if (failedTask === undefined) {
      throw new Error('Error task was not started');
    }

    await testApp.publishPairResult({
      taskId: failedTask.id,
      statementId: second,
      pairs: [],
      usage: {
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
      },
      error: 'Модель не смогла разобрать ответ',
    });

    const failed = await waitForTask(researchId, failedTask.id);

    expect(failed.done).toBe(true);
    expect(failed.error).toBeNull();
    expect(failed.errorKind).toBeNull();
    expect(failed.statements[0]).toMatchObject({
      statementId: second,
      done: true,
      error: 'Модель не смогла разобрать ответ',
    });
  });

  it('pins, reorders, unpins pairs, updates notes and rejects TIME_SHIFT', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Первый', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Второй', order: 2 });
    const third = await seedStatement({ sourceId, text: 'Третий', order: 3 });
    const pairOne = await seedPair({
      researchId,
      type: 'contradiction',
      statement1Id: first,
      statement2Id: second,
    });
    const pairTwo = await seedPair({
      researchId,
      type: 'contradiction',
      statement1Id: first,
      statement2Id: third,
    });

    const pinnedFirst = await testApp.graphql<{ pinStatementPair: PairData }>(
      PIN_PAIR_MUTATION,
      { pairId: pairOne },
      userToken,
    );

    expect(pinnedFirst.data?.pinStatementPair.pinOrder).toBe(1);

    const pinnedSecond = await testApp.graphql<{ pinStatementPair: PairData }>(
      PIN_PAIR_MUTATION,
      { pairId: pairTwo },
      userToken,
    );

    expect(pinnedSecond.data?.pinStatementPair.pinOrder).toBe(2);

    const reordered = await testApp.graphql<{
      reorderPinnedPairs: ReadonlyArray<{ readonly id: string; readonly pinOrder: number }>;
    }>(
      REORDER_PAIRS_MUTATION,
      { researchId, statementId: first, type: 'CONTRADICTION', pairIds: [pairTwo, pairOne] },
      userToken,
    );

    expect(reordered.errors).toBeUndefined();
    expect(reordered.data?.reorderPinnedPairs.map((pair) => pair.id)).toEqual([pairTwo, pairOne]);

    const unpinned = await testApp.graphql<{ unpinStatementPair: PairData }>(
      UNPIN_PAIR_MUTATION,
      { pairId: pairTwo },
      userToken,
    );

    expect(unpinned.data?.unpinStatementPair.pinOrder).toBeNull();

    const repinned = await testApp.graphql<{ pinStatementPair: PairData }>(
      PIN_PAIR_MUTATION,
      { pairId: pairOne },
      userToken,
    );

    expect(repinned.data?.pinStatementPair.pinOrder).toBe(1);

    const note = await testApp.graphql<{ updateStatementPairNote: PairData }>(
      UPDATE_NOTE_MUTATION,
      { pairId: pairOne, note: 'Важная заметка' },
      userToken,
    );

    expect(note.data?.updateStatementPairNote.note).toBe('Важная заметка');

    const cleared = await testApp.graphql<{ updateStatementPairNote: PairData }>(
      UPDATE_NOTE_MUTATION,
      { pairId: pairOne, note: null },
      userToken,
    );

    expect(cleared.data?.updateStatementPairNote.note).toBeNull();

    const timeShift = await testApp.graphql<{ pinStatementPair: PairData | null }>(
      PIN_PAIR_MUTATION,
      { pairId: pairTwo },
      otherUserToken,
    );

    expect(timeShift.data?.pinStatementPair).toBeNull();
    expect(timeShift.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('purges pairs and repairs pins when statements leave the research', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Первый', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Второй', order: 2 });
    const third = await seedStatement({ sourceId, text: 'Третий', order: 3 });
    const removedPair = await seedPair({
      researchId,
      type: 'contradiction',
      statement1Id: first,
      statement2Id: second,
    });
    const keptPair = await seedPair({
      researchId,
      type: 'contradiction',
      statement1Id: first,
      statement2Id: third,
    });

    await testApp.app.mongo.db
      .collection('statementsPairs')
      .updateMany({ researchId: new ObjectId(researchId) }, { $set: { pinOrder: 1 } });
    await testApp.app.mongo.db
      .collection('statementsPairs')
      .updateOne({ _id: new ObjectId(keptPair) }, { $set: { pinOrder: 2 } });
    await testApp.app.mongo.db.collection('researches').updateOne(
      { _id: new ObjectId(researchId) },
      {
        $set: {
          pinnedStatementIds: [second],
          pinnedStatementsByType: { contradiction: [second], doubleStandard: [] },
          selectedPairIds: [new ObjectId(removedPair), new ObjectId(keptPair)],
        },
      },
    );

    await purgeStatementPairs(testApp.app.mongo.db, [second]);

    const remaining = await testApp.app.mongo.db
      .collection<{ readonly _id: ObjectId; readonly pinOrder: number | null }>('statementsPairs')
      .find({ researchId: new ObjectId(researchId) })
      .toArray();
    const research = await testApp.app.mongo.db
      .collection<{
        readonly pinnedStatementIds: ReadonlyArray<string>;
        readonly pinnedStatementsByType: {
          readonly contradiction: ReadonlyArray<string>;
          readonly doubleStandard: ReadonlyArray<string>;
        };
        readonly selectedPairIds: ReadonlyArray<ObjectId>;
      }>('researches')
      .findOne({ _id: new ObjectId(researchId) });

    expect(remaining).toHaveLength(1);
    expect(remaining[0]?._id.toHexString()).toBe(keptPair);
    expect(remaining[0]?.pinOrder).toBe(1);
    expect(research?.pinnedStatementIds).toEqual([]);
    expect(research?.pinnedStatementsByType.contradiction).toEqual([]);
    expect(research?.selectedPairIds.map((pairId) => pairId.toHexString())).toEqual([keptPair]);
  });

  it('rejects TIME_SHIFT results panel and starts without candidates', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Первый', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Второй', order: 2 });

    await upsertVectors([first, second], sourceId, researchId);

    const timeShift = await testApp.graphql<{
      statementsWithPairs: StatementsWithPairsData;
    }>(STATEMENTS_WITH_PAIRS_QUERY, { researchId, type: 'TIME_SHIFT' }, userToken);

    expect(timeShift.errors?.[0]?.extensions?.code).toBe('CONFLICT');

    await testApp.app.qdrant.client.delete(testApp.app.qdrant.collection, {
      wait: true,
      filter: { must: [{ key: 'sourceId', match: { value: sourceId } }] },
    });

    const started = await testApp.graphql<{ startPairSearch: TaskData | null }>(
      START_SEARCH_MUTATION,
      { researchId, statementIds: [first], type: 'CONTRADICTION', sensitivity: 50 },
      userToken,
    );

    expect(started.data?.startPairSearch).toBeNull();
    expect(started.errors?.[0]?.extensions?.code).toBe('CONFLICT');
  });

  it('reports hasActiveTasks only for the owner of active tasks', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Первый', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Второй', order: 2 });

    await upsertVectors([first, second], sourceId, researchId);

    const before = await testApp.graphql<{ hasActiveTasks: boolean }>(
      ACTIVE_TASKS_QUERY,
      undefined,
      userToken,
    );

    expect(before.data?.hasActiveTasks).toBe(false);

    const started = await testApp.graphql<{ startPairSearch: TaskData }>(
      START_SEARCH_MUTATION,
      { researchId, statementIds: [first], type: 'CONTRADICTION', sensitivity: 50 },
      userToken,
    );
    const task = started.data?.startPairSearch;

    if (task === undefined) {
      throw new Error('Task was not started');
    }

    const during = await testApp.graphql<{ hasActiveTasks: boolean }>(
      ACTIVE_TASKS_QUERY,
      undefined,
      userToken,
    );
    const otherUser = await testApp.graphql<{ hasActiveTasks: boolean }>(
      ACTIVE_TASKS_QUERY,
      undefined,
      otherUserToken,
    );

    expect(during.data?.hasActiveTasks).toBe(true);
    expect(otherUser.data?.hasActiveTasks).toBe(false);

    await testApp.publishPairResult({
      taskId: task.id,
      statementId: first,
      pairs: [],
      usage: {
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
        reasoningTokens: 0,
      },
      error: null,
    });

    await waitForTask(researchId, task.id);

    const after = await testApp.graphql<{ hasActiveTasks: boolean }>(
      ACTIVE_TASKS_QUERY,
      undefined,
      userToken,
    );

    expect(after.data?.hasActiveTasks).toBe(false);
  });

  it('delivers activeTasksChanged to the owner only', async () => {
    const { researchId, sourceId } = await createResearchWithSource();
    const first = await seedStatement({ sourceId, text: 'Первый', order: 1 });
    const second = await seedStatement({ sourceId, text: 'Второй', order: 2 });

    await upsertVectors([first, second], sourceId, researchId);

    const ownerSubscription = await testApp.subscribe<{ activeTasksChanged: boolean }>(
      ACTIVE_TASKS_SUBSCRIPTION,
      userToken,
    );
    const otherSubscription = await testApp.subscribe<{ activeTasksChanged: boolean }>(
      ACTIVE_TASKS_SUBSCRIPTION,
      otherUserToken,
    );

    try {
      await ownerSubscription.ready();
      await otherSubscription.ready();

      const started = await testApp.graphql<{ startPairSearch: TaskData }>(
        START_SEARCH_MUTATION,
        { researchId, statementIds: [first], type: 'CONTRADICTION', sensitivity: 50 },
        userToken,
      );
      const task = started.data?.startPairSearch;

      if (task === undefined) {
        throw new Error('Task was not started');
      }

      const startedEvent = await ownerSubscription.next();

      expect(startedEvent.data?.activeTasksChanged).toBe(true);

      await testApp.publishPairResult({
        taskId: task.id,
        statementId: first,
        pairs: [],
        usage: {
          inputTokens: 1,
          cachedInputTokens: 0,
          outputTokens: 1,
          reasoningTokens: 0,
        },
        error: null,
      });

      await waitForTask(researchId, task.id);

      const completedEvent = await ownerSubscription.next();

      expect(completedEvent.data?.activeTasksChanged).toBe(false);
      await expect(otherSubscription.next(1_000)).rejects.toThrow(
        'Timed out waiting for a subscription event',
      );
    } finally {
      await ownerSubscription.close();
      await otherSubscription.close();
    }
  });

  it('rejects subscriptions without a valid JWT', async () => {
    const unauthorized = await testApp.subscribe<{ activeTasksChanged: boolean }>(
      ACTIVE_TASKS_SUBSCRIPTION,
      '',
    );

    try {
      await expect(unauthorized.next(5_000)).rejects.toThrow();
    } finally {
      await unauthorized.close();
    }
  });
});
