import { randomUUID } from 'node:crypto';
import { ObjectId, type Db, type Filter, type UpdateFilter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { conflictError, notFoundError } from '../../graphql/errors.js';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type {
  StatementVectorPoint,
  StatementsVectorStore,
} from '../../integrations/vector-store.js';
import {
  pairsTaskDocumentSchema,
  toStoragePairType,
  toTask,
  type PairTypeStorage,
  type PairsTaskDocument,
} from '../analysis/validation.js';
import { createStatementsService } from '../statements/service.js';
import type { Statement, StatementDocument } from '../statements/validation.js';
import { sourceTypeSchema } from '../sources/validation.js';
import {
  buildResearchTitle,
  mergeAnalysisStatus,
  prependSearchHistory,
  type AnalysisPairRecord,
  type AnalysisTaskRecord,
} from './logic.js';
import {
  researchDocumentSchema,
  researchListItemSchema,
  researchSchema,
  type AddResearchSearchHistoryInput,
  type AddResearchSourceInput,
  type CreateResearchStatementInput,
  type PinStatementInput,
  type RemoveResearchSourceInput,
  type ReorderPinnedStatementsInput,
  type ReorderResearchSourcesInput,
  type Research,
  type ResearchDocument,
  type ResearchListItem,
  type ResearchSource,
  type SetSelectedPairsInput,
  type UnpinStatementInput,
  type UpdateResearchTitleInput,
} from './validation.js';

const RESEARCHES_COLLECTION = 'researches';
const SOURCES_COLLECTION = 'sources';
const STATEMENTS_COLLECTION = 'statements';
const STATEMENTS_PAIRS_COLLECTION = 'statementsPairs';
const TASKS_COLLECTION = 'tasks';

interface SourceRecord {
  readonly _id: ObjectId;
  readonly title: string;
  readonly userId: string;
  readonly type: string;
  readonly isArchived: boolean;
}

interface StatementPairRecord {
  readonly _id: ObjectId;
  readonly researchId: ObjectId;
  readonly type: PairTypeStorage;
  readonly statement1Id: string;
  readonly statement2Id: string;
  readonly pinOrder: number | null;
}

interface PinnedStatementsByTypeUpdate {
  contradiction: string[];
  doubleStandard: string[];
}

export interface ResearchesServiceDependencies {
  readonly db: Db;
  readonly embeddings: EmbeddingsClient;
  readonly vectorStore: StatementsVectorStore;
  readonly now?: () => Date;
}

export interface ResearchesService {
  readonly list: (scope: AccessScope) => Promise<ResearchListItem[]>;
  readonly findById: (id: string, scope: AccessScope) => Promise<Research | null>;
  readonly create: (scope: AccessScope) => Promise<Research>;
  readonly updateTitle: (input: UpdateResearchTitleInput, scope: AccessScope) => Promise<Research>;
  readonly addSource: (input: AddResearchSourceInput, scope: AccessScope) => Promise<Research>;
  readonly removeSource: (
    input: RemoveResearchSourceInput,
    scope: AccessScope,
  ) => Promise<Research>;
  readonly createStatement: (
    input: CreateResearchStatementInput,
    scope: AccessScope,
  ) => Promise<Statement>;
  readonly pinStatement: (input: PinStatementInput, scope: AccessScope) => Promise<Research>;
  readonly unpinStatement: (input: UnpinStatementInput, scope: AccessScope) => Promise<Research>;
  readonly reorderPinnedStatements: (
    input: ReorderPinnedStatementsInput,
    scope: AccessScope,
  ) => Promise<Research>;
  readonly reorderSources: (
    input: ReorderResearchSourcesInput,
    scope: AccessScope,
  ) => Promise<Research>;
  readonly addSearchHistory: (
    input: AddResearchSearchHistoryInput,
    scope: AccessScope,
  ) => Promise<Research>;
  readonly setSelectedPairs: (
    input: SetSelectedPairsInput,
    scope: AccessScope,
  ) => Promise<Research>;
}

export function researchOwnerFilter(scope: AccessScope): Filter<ResearchDocument> {
  return scope.isAdmin ? {} : { userId: scope.userId };
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function pinnedKey(type: 'CONTRADICTION' | 'DOUBLE_STANDARD'): keyof PinnedStatementsByTypeUpdate {
  return type === 'CONTRADICTION' ? 'contradiction' : 'doubleStandard';
}

export function createResearchesService(
  dependencies: ResearchesServiceDependencies,
): ResearchesService {
  const researches = dependencies.db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const sources = dependencies.db.collection<SourceRecord>(SOURCES_COLLECTION);
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);
  const statementsPairs = dependencies.db.collection<StatementPairRecord>(
    STATEMENTS_PAIRS_COLLECTION,
  );
  const tasks = dependencies.db.collection<PairsTaskDocument>(TASKS_COLLECTION);
  const statementsService = createStatementsService({ db: dependencies.db });

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  function sourceAccessFilter(scope: AccessScope): Filter<SourceRecord> {
    return {
      isArchived: false,
      ...(scope.isAdmin ? {} : { userId: scope.userId }),
    };
  }

  async function findDocument(id: string, scope: AccessScope): Promise<ResearchDocument | null> {
    if (!ObjectId.isValid(id)) {
      return null;
    }

    const document = await researches.findOne({
      _id: new ObjectId(id),
      ...researchOwnerFilter(scope),
    });

    if (document === null) {
      return null;
    }

    return researchDocumentSchema.parse(document);
  }

  async function getDocument(id: string, scope: AccessScope): Promise<ResearchDocument> {
    const document = await findDocument(id, scope);

    if (document === null) {
      throw notFoundError('Research');
    }

    return document;
  }

  async function loadSources(
    sourceIds: readonly ObjectId[],
    scope: AccessScope,
  ): Promise<ResearchSource[]> {
    if (sourceIds.length === 0) {
      return [];
    }

    const documents = await sources
      .find({ _id: { $in: [...sourceIds] }, ...sourceAccessFilter(scope) })
      .toArray();
    const byId = new Map(documents.map((document) => [document._id.toHexString(), document]));

    return sourceIds
      .map((sourceId) => byId.get(sourceId.toHexString()))
      .filter((document): document is SourceRecord => document !== undefined)
      .map((document) => ({
        id: document._id.toHexString(),
        title: document.title,
        type: sourceTypeSchema.parse(document.type),
      }));
  }

  async function loadResearch(document: ResearchDocument, scope: AccessScope): Promise<Research> {
    const parsed = researchDocumentSchema.parse(document);
    const researchSources = await loadSources(parsed.sourceIds, scope);
    const accessibleSourceIds = researchSources.map((source) => new ObjectId(source.id));

    const statementConditions: Filter<StatementDocument>[] = [{ researchId: parsed._id }];

    if (accessibleSourceIds.length > 0) {
      statementConditions.push({ sourceId: { $in: accessibleSourceIds } });
    }

    const statementDocuments = await statements.find({ $or: statementConditions }).toArray();
    const statementIds = new Set(statementDocuments.map((statement) => statement._id));

    const pinnedStatementIds = parsed.pinnedStatementIds.filter((id) => statementIds.has(id));

    async function filterPinnedByType(
      ids: readonly string[],
      type: PairTypeStorage,
    ): Promise<string[]> {
      const candidates = ids.filter((id) => statementIds.has(id));

      if (candidates.length === 0) {
        return [];
      }

      const pairDocuments = await statementsPairs
        .find({
          researchId: parsed._id,
          type,
          statement1Id: { $in: candidates },
        })
        .toArray();
      const withPairs = new Set(pairDocuments.map((pair) => pair.statement1Id));

      return candidates.filter((id) => withPairs.has(id));
    }

    const pinnedStatementsByType = {
      contradiction: await filterPinnedByType(
        parsed.pinnedStatementsByType.contradiction,
        'contradiction',
      ),
      doubleStandard: await filterPinnedByType(
        parsed.pinnedStatementsByType.doubleStandard,
        'double_standard',
      ),
    };

    let selectedPairIds: string[] = [];

    if (parsed.selectedPairIds.length > 0) {
      const pairDocuments = await statementsPairs
        .find({ _id: { $in: parsed.selectedPairIds }, researchId: parsed._id })
        .toArray();
      const existing = new Set(pairDocuments.map((pair) => pair._id.toHexString()));
      selectedPairIds = parsed.selectedPairIds
        .map((pairId) => pairId.toHexString())
        .filter((pairId) => existing.has(pairId));
    }

    const taskDocuments = await tasks
      .find({ researchId: parsed._id, kind: 'pairs_search' })
      .sort({ createdAt: -1, _id: -1 })
      .toArray();
    const researchTasks = taskDocuments.map((task) => pairsTaskDocumentSchema.parse(task));
    const pairRecords: AnalysisPairRecord[] = (
      await statementsPairs.find({ researchId: parsed._id }).toArray()
    ).map((pair) => ({ statementId: pair.statement1Id, type: pair.type }));
    const completedTaskRecords: AnalysisTaskRecord[] = researchTasks
      .filter((task) => task.done)
      .map((task) => ({ type: task.type, statements: task.statements }));

    return researchSchema.parse({
      id: parsed._id.toHexString(),
      title: parsed.title,
      sources: researchSources,
      pinnedStatementIds,
      pinnedStatementsByType,
      selectedPairIds,
      searchHistory: parsed.searchHistory.map((entry) => ({
        query: entry.query,
        sensitivity: entry.sensitivity,
      })),
      tasks: researchTasks.map((task) => toTask(task)),
      statementsTotal: statementDocuments.length,
      analysisStatus: mergeAnalysisStatus(pairRecords, completedTaskRecords, statementIds),
      createdAt: parsed.createdAt.toISOString(),
      updatedAt: parsed.updatedAt.toISOString(),
    });
  }

  async function updateResearch(
    id: ObjectId,
    update: UpdateFilter<ResearchDocument>['$set'],
    scope: AccessScope,
  ): Promise<Research> {
    const document = await researches.findOneAndUpdate(
      { _id: id, ...researchOwnerFilter(scope) },
      { $set: { ...update, updatedAt: currentDate() } },
      { returnDocument: 'after' },
    );

    if (document === null) {
      throw notFoundError('Research');
    }

    return loadResearch(researchDocumentSchema.parse(document), scope);
  }

  async function ensureStatementInResearch(
    document: ResearchDocument,
    statementId: string,
  ): Promise<void> {
    const statement = await statements.findOne({
      _id: statementId,
      $or: [{ sourceId: { $in: document.sourceIds } }, { researchId: document._id }],
    });

    if (statement === null) {
      throw notFoundError('Statement');
    }
  }

  return {
    async list(scope: AccessScope): Promise<ResearchListItem[]> {
      const documents = await researches
        .find(researchOwnerFilter(scope))
        .sort({ createdAt: -1, _id: -1 })
        .toArray();

      return documents.map((document) =>
        researchListItemSchema.parse({
          id: document._id.toHexString(),
          title: document.title,
        }),
      );
    },

    async findById(id: string, scope: AccessScope): Promise<Research | null> {
      const document = await findDocument(id, scope);

      if (document === null) {
        return null;
      }

      return loadResearch(document, scope);
    },

    async create(scope: AccessScope): Promise<Research> {
      const existingCount = await researches.countDocuments({ userId: scope.userId });
      const now = currentDate();
      const document = researchDocumentSchema.parse({
        _id: new ObjectId(),
        title: buildResearchTitle(existingCount),
        userId: scope.userId,
        sourceIds: [],
        pinnedStatementIds: [],
        pinnedStatementsByType: { contradiction: [], doubleStandard: [] },
        selectedPairIds: [],
        searchHistory: [],
        createdAt: now,
        updatedAt: now,
      });

      await researches.insertOne(document);

      return loadResearch(document, scope);
    },

    async updateTitle(input: UpdateResearchTitleInput, scope: AccessScope): Promise<Research> {
      const document = await getDocument(input.id, scope);

      return updateResearch(document._id, { title: input.title }, scope);
    },

    async addSource(input: AddResearchSourceInput, scope: AccessScope): Promise<Research> {
      const document = await getDocument(input.researchId, scope);
      const sourceId = new ObjectId(input.sourceId);
      const source = await sources.findOne({
        _id: sourceId,
        ...sourceAccessFilter(scope),
      });

      if (source === null) {
        throw notFoundError('Source');
      }

      if (document.sourceIds.some((existing) => existing.equals(sourceId))) {
        return loadResearch(document, scope);
      }

      return updateResearch(document._id, { sourceIds: [...document.sourceIds, sourceId] }, scope);
    },

    async removeSource(input: RemoveResearchSourceInput, scope: AccessScope): Promise<Research> {
      const document = await getDocument(input.researchId, scope);
      const sourceId = new ObjectId(input.sourceId);

      if (!document.sourceIds.some((existing) => existing.equals(sourceId))) {
        return loadResearch(document, scope);
      }

      const removedStatements = await statements.find({ sourceId }).toArray();
      const removedStatementIds = removedStatements.map((statement) => statement._id);
      const removedStatementIdSet = new Set(removedStatementIds);

      let selectedPairIds = document.selectedPairIds;

      if (removedStatementIds.length > 0) {
        const affectedPairs = await statementsPairs
          .find({
            researchId: document._id,
            $or: [
              { statement1Id: { $in: removedStatementIds } },
              { statement2Id: { $in: removedStatementIds } },
            ],
          })
          .toArray();
        const removedPairIds = affectedPairs.map((pair) => pair._id);
        const removedPairIdSet = new Set(removedPairIds.map((pairId) => pairId.toHexString()));

        selectedPairIds = document.selectedPairIds.filter(
          (pairId) => !removedPairIdSet.has(pairId.toHexString()),
        );

        if (removedPairIds.length > 0) {
          await statementsPairs.deleteMany({ _id: { $in: removedPairIds } });
        }

        const boundaries = new Map<
          string,
          { readonly type: PairTypeStorage; readonly statement1Id: string }
        >();

        for (const pair of affectedPairs) {
          boundaries.set(`${pair.type}:${pair.statement1Id}`, {
            type: pair.type,
            statement1Id: pair.statement1Id,
          });
        }

        for (const boundary of boundaries.values()) {
          const remaining = await statementsPairs
            .find({
              researchId: document._id,
              type: boundary.type,
              statement1Id: boundary.statement1Id,
              pinOrder: { $ne: null },
            })
            .sort({ pinOrder: 1, _id: 1 })
            .toArray();
          let pinOrder = 1;

          for (const pair of remaining) {
            await statementsPairs.updateOne({ _id: pair._id }, { $set: { pinOrder } });
            pinOrder += 1;
          }
        }
      }

      const pinnedStatementsByType: PinnedStatementsByTypeUpdate = {
        contradiction: document.pinnedStatementsByType.contradiction.filter(
          (id) => !removedStatementIdSet.has(id),
        ),
        doubleStandard: document.pinnedStatementsByType.doubleStandard.filter(
          (id) => !removedStatementIdSet.has(id),
        ),
      };

      return updateResearch(
        document._id,
        {
          sourceIds: document.sourceIds.filter((existing) => !existing.equals(sourceId)),
          pinnedStatementIds: document.pinnedStatementIds.filter(
            (id) => !removedStatementIdSet.has(id),
          ),
          pinnedStatementsByType,
          selectedPairIds,
        },
        scope,
      );
    },

    async createStatement(
      input: CreateResearchStatementInput,
      scope: AccessScope,
    ): Promise<Statement> {
      const document = await getDocument(input.researchId, scope);
      const lastStatement = await statements
        .find({ researchId: document._id })
        .sort({ order: -1, _id: -1 })
        .limit(1)
        .next();
      const id = randomUUID();
      const createdAt = currentDate();
      const order = lastStatement === null ? 1 : lastStatement.order + 1;
      const statement = await statementsService.createInResearch({
        id,
        researchId: document._id.toHexString(),
        text: input.text,
        order,
        createdAt,
      });

      try {
        const vector = await dependencies.embeddings.embed(input.text);
        const points: StatementVectorPoint[] = [
          {
            id,
            sourceId: null,
            researchId: document._id.toHexString(),
            authorId: null,
            text: input.text,
          },
        ];
        await dependencies.vectorStore.upsert(points, [vector]);
      } catch (error) {
        await statements.deleteOne({ _id: id });

        throw error;
      }

      return statement;
    },

    async pinStatement(input: PinStatementInput, scope: AccessScope): Promise<Research> {
      if (input.type === 'TIME_SHIFT') {
        throw conflictError('Закрепление тезисов типа TIME_SHIFT не поддерживается');
      }

      const document = await getDocument(input.researchId, scope);
      await ensureStatementInResearch(document, input.statementId);

      if (input.type === null) {
        if (document.pinnedStatementIds.includes(input.statementId)) {
          return loadResearch(document, scope);
        }

        return updateResearch(
          document._id,
          { pinnedStatementIds: [...document.pinnedStatementIds, input.statementId] },
          scope,
        );
      }

      const storageType = toStoragePairType(input.type);
      const pairsCount = await statementsPairs.countDocuments({
        researchId: document._id,
        type: storageType,
        statement1Id: input.statementId,
      });

      if (pairsCount === 0) {
        throw conflictError('Нельзя закрепить тезис без пар выбранного типа');
      }

      const key = pinnedKey(input.type);
      const current = document.pinnedStatementsByType[key];

      if (current.includes(input.statementId)) {
        return loadResearch(document, scope);
      }

      return updateResearch(
        document._id,
        {
          pinnedStatementsByType: {
            ...document.pinnedStatementsByType,
            [key]: [...current, input.statementId],
          },
        },
        scope,
      );
    },

    async unpinStatement(input: UnpinStatementInput, scope: AccessScope): Promise<Research> {
      if (input.type === 'TIME_SHIFT') {
        throw conflictError('Закрепление тезисов типа TIME_SHIFT не поддерживается');
      }

      const document = await getDocument(input.researchId, scope);

      if (input.type === null) {
        return updateResearch(
          document._id,
          {
            pinnedStatementIds: document.pinnedStatementIds.filter(
              (id) => id !== input.statementId,
            ),
          },
          scope,
        );
      }

      const key = pinnedKey(input.type);

      return updateResearch(
        document._id,
        {
          pinnedStatementsByType: {
            ...document.pinnedStatementsByType,
            [key]: document.pinnedStatementsByType[key].filter((id) => id !== input.statementId),
          },
        },
        scope,
      );
    },

    async reorderPinnedStatements(
      input: ReorderPinnedStatementsInput,
      scope: AccessScope,
    ): Promise<Research> {
      if (input.type === 'TIME_SHIFT') {
        throw conflictError('Закрепление тезисов типа TIME_SHIFT не поддерживается');
      }

      const document = await getDocument(input.researchId, scope);

      if (input.type === null) {
        const current = new Set(document.pinnedStatementIds);
        const reordered = unique(input.statementIds.filter((id) => current.has(id)));

        return updateResearch(document._id, { pinnedStatementIds: reordered }, scope);
      }

      const key = pinnedKey(input.type);
      const current = new Set(document.pinnedStatementsByType[key]);
      const reordered = unique(input.statementIds.filter((id) => current.has(id)));

      return updateResearch(
        document._id,
        {
          pinnedStatementsByType: {
            ...document.pinnedStatementsByType,
            [key]: reordered,
          },
        },
        scope,
      );
    },

    async reorderSources(
      input: ReorderResearchSourcesInput,
      scope: AccessScope,
    ): Promise<Research> {
      const document = await getDocument(input.researchId, scope);
      const current = new Map(
        document.sourceIds.map((sourceId) => [sourceId.toHexString(), sourceId]),
      );
      const reordered = unique(input.sourceIds)
        .map((sourceId) => current.get(sourceId))
        .filter((sourceId): sourceId is ObjectId => sourceId !== undefined);

      return updateResearch(document._id, { sourceIds: reordered }, scope);
    },

    async addSearchHistory(
      input: AddResearchSearchHistoryInput,
      scope: AccessScope,
    ): Promise<Research> {
      const document = await getDocument(input.researchId, scope);
      const searchHistory = prependSearchHistory(document.searchHistory, {
        query: input.query,
        sensitivity: input.sensitivity,
        createdAt: currentDate(),
      });

      return updateResearch(document._id, { searchHistory }, scope);
    },

    async setSelectedPairs(input: SetSelectedPairsInput, scope: AccessScope): Promise<Research> {
      const document = await getDocument(input.researchId, scope);
      const pairIds = input.pairIds.map((pairId) => new ObjectId(pairId));
      let selectedPairIds: ObjectId[] = [];

      if (pairIds.length > 0) {
        const pairDocuments = await statementsPairs
          .find({ _id: { $in: pairIds }, researchId: document._id })
          .toArray();
        const existing = new Set(pairDocuments.map((pair) => pair._id.toHexString()));
        selectedPairIds = pairIds.filter((pairId) => existing.has(pairId.toHexString()));
      }

      return updateResearch(document._id, { selectedPairIds }, scope);
    },
  };
}
