import { ObjectId, type Db, type UpdateFilter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { conflictError, notFoundError } from '../../graphql/errors.js';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import {
  emptyTokenUsage,
  pairsTaskDocumentSchema,
  toStoragePairType,
  type PairsTaskDocument,
  type TokenEstimate,
} from '../analysis/validation.js';
import { researchOwnerFilter } from '../researches/service.js';
import type { ResearchDocument } from '../researches/validation.js';
import { toStatement } from '../statements/service.js';
import type { StatementDocument } from '../statements/validation.js';
import type { TaskEventsPublisher } from '../tasks/events.js';
import { createCandidateAnalysisService, type StatementWithCandidates } from './analysis.js';
import { estimateAnalysisTokens, type AnalysisEstimateConfig } from './logic.js';
import type { PairSearchQueue } from './queue.js';
import {
  estimateAnalysisInputSchema,
  pairSearchTaskMessageSchema,
  pinStatementPairInputSchema,
  reorderPinnedPairsInputSchema,
  startPairSearchInputSchema,
  statementCandidatesInputSchema,
  statementPairDocumentSchema,
  statementPairSchema,
  updateStatementPairNoteInputSchema,
  type EstimateAnalysisInput,
  type PinStatementPairInput,
  type ReorderPinnedPairsInput,
  type StartPairSearchInput,
  type StatementCandidate,
  type StatementPair,
  type StatementPairDocument,
  type UpdateStatementPairNoteInput,
} from './validation.js';

const TASKS_COLLECTION = 'tasks';
const STATEMENTS_PAIRS_COLLECTION = 'statementsPairs';
const STATEMENTS_COLLECTION = 'statements';

const NO_CANDIDATES_MESSAGE =
  'Для одного или нескольких тезисов не найдено кандидатов. Уменьшите чувствительность или добавьте источники в исследование';

export interface PairsServiceDependencies {
  readonly db: Db;
  readonly vectorStore: StatementsVectorStore;
  readonly queue: PairSearchQueue;
  readonly config: AnalysisEstimateConfig;
  readonly taskEvents: TaskEventsPublisher;
  readonly now?: () => Date;
}

export interface PairsService {
  readonly candidates: (input: unknown, scope: AccessScope) => Promise<StatementCandidate[]>;
  readonly estimate: (input: EstimateAnalysisInput, scope: AccessScope) => Promise<TokenEstimate>;
  readonly start: (input: StartPairSearchInput, scope: AccessScope) => Promise<PairsTaskDocument>;
  readonly pin: (input: PinStatementPairInput, scope: AccessScope) => Promise<StatementPair>;
  readonly unpin: (input: PinStatementPairInput, scope: AccessScope) => Promise<StatementPair>;
  readonly reorder: (
    input: ReorderPinnedPairsInput,
    scope: AccessScope,
  ) => Promise<StatementPair[]>;
  readonly updateNote: (
    input: UpdateStatementPairNoteInput,
    scope: AccessScope,
  ) => Promise<StatementPair>;
}

export function createPairsService(dependencies: PairsServiceDependencies): PairsService {
  const researches = dependencies.db.collection<ResearchDocument>('researches');
  const tasks = dependencies.db.collection<PairsTaskDocument>(TASKS_COLLECTION);
  const statementsPairs = dependencies.db.collection<StatementPairDocument>(
    STATEMENTS_PAIRS_COLLECTION,
  );
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);
  const candidates = createCandidateAnalysisService({
    db: dependencies.db,
    vectorStore: dependencies.vectorStore,
  });

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  async function findPairDocument(
    pairId: string,
    scope: AccessScope,
  ): Promise<StatementPairDocument | null> {
    if (!ObjectId.isValid(pairId)) {
      return null;
    }

    const pair = await statementsPairs.findOne({ _id: new ObjectId(pairId) });

    if (pair === null) {
      return null;
    }

    const research = await researches.findOne({
      _id: pair.researchId,
      ...researchOwnerFilter(scope),
    });

    if (research === null) {
      return null;
    }

    return statementPairDocumentSchema.parse(pair);
  }

  async function getPairDocument(
    pairId: string,
    scope: AccessScope,
  ): Promise<StatementPairDocument> {
    const pair = await findPairDocument(pairId, scope);

    if (pair === null) {
      throw notFoundError('StatementPair');
    }

    return pair;
  }

  async function toOutput(pair: StatementPairDocument): Promise<StatementPair> {
    const documents = await statements
      .find({ _id: { $in: [pair.statement1Id, pair.statement2Id] } })
      .toArray();
    const byId = new Map(documents.map((document) => [document._id, document]));
    const statement1 = byId.get(pair.statement1Id);
    const statement2 = byId.get(pair.statement2Id);

    if (statement1 === undefined || statement2 === undefined) {
      throw notFoundError('Statement');
    }

    return statementPairSchema.parse({
      id: pair._id.toHexString(),
      statement1: toStatement(statement1),
      statement2: toStatement(statement2),
      explanation: pair.explanation,
      pinOrder: pair.pinOrder,
      note: pair.note,
    });
  }

  async function loadPinned(
    researchId: ObjectId,
    type: StatementPairDocument['type'],
    statement1Id: string,
  ): Promise<StatementPairDocument[]> {
    return statementsPairs
      .find({
        researchId,
        type,
        statement1Id,
        pinOrder: { $ne: null },
      })
      .sort({ pinOrder: 1, _id: 1 })
      .toArray();
  }

  async function renumberPinned(
    researchId: ObjectId,
    type: StatementPairDocument['type'],
    statement1Id: string,
  ): Promise<void> {
    const pinned = await loadPinned(researchId, type, statement1Id);
    let pinOrder = 1;

    for (const pair of pinned) {
      await statementsPairs.updateOne({ _id: pair._id }, { $set: { pinOrder } });
      pinOrder += 1;
    }
  }

  async function ensureStatementInResearch(
    research: ResearchDocument,
    statementId: string,
  ): Promise<void> {
    const document = await statements.findOne({
      _id: statementId,
      $or: [{ sourceId: { $in: research.sourceIds } }, { researchId: research._id }],
    });

    if (document === null) {
      throw notFoundError('Statement');
    }
  }

  return {
    async candidates(input: unknown, scope: AccessScope): Promise<StatementCandidate[]> {
      const parsed = statementCandidatesInputSchema.parse(input);
      const context = await candidates.loadContext(parsed.researchId, scope);

      return candidates.candidatesFor(context, parsed.statementId, parsed.sensitivity);
    },

    async estimate(input: EstimateAnalysisInput, scope: AccessScope): Promise<TokenEstimate> {
      const parsed = estimateAnalysisInputSchema.parse(input);
      const context = await candidates.loadContext(parsed.researchId, scope);
      const selected: StatementWithCandidates[] = await candidates.candidatesForStatements(
        context,
        parsed.statementIds,
        parsed.sensitivity,
      );

      return estimateAnalysisTokens(
        selected.map((statement) => ({
          sourceText: statement.text,
          candidateTexts: statement.candidates.map((candidate) => candidate.text),
        })),
        dependencies.config,
      );
    },

    async start(input: StartPairSearchInput, scope: AccessScope): Promise<PairsTaskDocument> {
      const parsed = startPairSearchInputSchema.parse(input);
      const context = await candidates.loadContext(parsed.researchId, scope);
      const storageType = toStoragePairType(parsed.type);
      const overlappingTask = await tasks.findOne(
        {
          kind: 'pairs_search',
          researchId: context.research._id,
          type: storageType,
          done: false,
          'statements.statementId': { $in: parsed.statementIds },
        },
        { projection: { _id: 1 } },
      );

      if (overlappingTask !== null) {
        throw conflictError('Незавершённая задача этого типа уже содержит выбранный тезис');
      }

      const selected = await candidates.candidatesForStatements(
        context,
        parsed.statementIds,
        parsed.sensitivity,
      );

      if (selected.some((statement) => statement.candidates.length === 0)) {
        throw conflictError(NO_CANDIDATES_MESSAGE);
      }

      const estimate = estimateAnalysisTokens(
        selected.map((statement) => ({
          sourceText: statement.text,
          candidateTexts: statement.candidates.map((candidate) => candidate.text),
        })),
        dependencies.config,
      );
      const taskId = new ObjectId();
      const createdAt = currentDate();
      const document = pairsTaskDocumentSchema.parse({
        _id: taskId,
        kind: 'pairs_search',
        researchId: context.research._id,
        type: storageType,
        sensitivity: parsed.sensitivity,
        statements: selected.map((statement) => ({
          statementId: statement.statementId,
          done: false,
          error: null,
          candidates: statement.candidates.map((candidate) => candidate.statementId),
        })),
        done: false,
        error: null,
        errorKind: null,
        estimate,
        usage: emptyTokenUsage(),
        createdAt,
      });
      const message = pairSearchTaskMessageSchema.parse({
        taskId: taskId.toHexString(),
        researchId: context.research._id.toHexString(),
        type: storageType,
        sensitivity: parsed.sensitivity,
        statements: selected,
      });

      await tasks.insertOne(document);

      try {
        await dependencies.queue.enqueue(message);
      } catch (error) {
        await tasks.deleteOne({ _id: taskId });
        throw error;
      }

      await dependencies.taskEvents.notifyResearchChanged(context.research._id);

      return document;
    },

    async pin(input: PinStatementPairInput, scope: AccessScope): Promise<StatementPair> {
      const parsed = pinStatementPairInputSchema.parse(input);
      const pair = await getPairDocument(parsed.pairId, scope);

      if (pair.type === 'time_shift') {
        throw conflictError('Закрепление пар типа TIME_SHIFT не поддерживается');
      }

      if (pair.pinOrder !== null) {
        return toOutput(pair);
      }

      const last = await statementsPairs
        .find({
          researchId: pair.researchId,
          type: pair.type,
          statement1Id: pair.statement1Id,
          pinOrder: { $ne: null },
        })
        .sort({ pinOrder: -1, _id: -1 })
        .limit(1)
        .next();
      const pinOrder = last === null || last.pinOrder === null ? 1 : last.pinOrder + 1;
      const update: UpdateFilter<StatementPairDocument> = { $set: { pinOrder } };

      await statementsPairs.updateOne({ _id: pair._id }, update);

      return toOutput({ ...pair, pinOrder });
    },

    async unpin(input: PinStatementPairInput, scope: AccessScope): Promise<StatementPair> {
      const parsed = pinStatementPairInputSchema.parse(input);
      const pair = await getPairDocument(parsed.pairId, scope);

      if (pair.pinOrder === null) {
        return toOutput(pair);
      }

      await statementsPairs.updateOne({ _id: pair._id }, { $set: { pinOrder: null } });
      await renumberPinned(pair.researchId, pair.type, pair.statement1Id);

      return toOutput({ ...pair, pinOrder: null });
    },

    async reorder(input: ReorderPinnedPairsInput, scope: AccessScope): Promise<StatementPair[]> {
      const parsed = reorderPinnedPairsInputSchema.parse(input);
      const research = await researches.findOne({
        _id: new ObjectId(parsed.researchId),
        ...researchOwnerFilter(scope),
      });

      if (research === null) {
        throw notFoundError('Research');
      }

      if (parsed.type === 'TIME_SHIFT') {
        throw conflictError('Закрепление пар типа TIME_SHIFT не поддерживается');
      }

      const researchDocument = research as ResearchDocument;
      await ensureStatementInResearch(researchDocument, parsed.statementId);
      const type = toStoragePairType(parsed.type);
      const pinned = await loadPinned(researchDocument._id, type, parsed.statementId);
      const currentIds = new Set(pinned.map((pair) => pair._id.toHexString()));
      const ordered = [...new Set(parsed.pairIds)].filter((pairId) => currentIds.has(pairId));
      const orderedSet = new Set(ordered);

      for (const pair of pinned) {
        const pairId = pair._id.toHexString();

        if (!orderedSet.has(pairId)) {
          ordered.push(pairId);
        }
      }

      let pinOrder = 1;

      for (const pairId of ordered) {
        await statementsPairs.updateOne(
          { _id: new ObjectId(pairId), researchId: researchDocument._id },
          { $set: { pinOrder } },
        );
        pinOrder += 1;
      }

      const reordered = await loadPinned(researchDocument._id, type, parsed.statementId);

      return Promise.all(reordered.map(toOutput));
    },

    async updateNote(
      input: UpdateStatementPairNoteInput,
      scope: AccessScope,
    ): Promise<StatementPair> {
      const parsed = updateStatementPairNoteInputSchema.parse(input);
      const pair = await getPairDocument(parsed.pairId, scope);
      const update: UpdateFilter<StatementPairDocument> = { $set: { note: parsed.note } };

      await statementsPairs.updateOne({ _id: pair._id }, update);

      return toOutput({ ...pair, note: parsed.note });
    },
  };
}
