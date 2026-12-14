import { ObjectId, type Db, type Filter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { notFoundError } from '../../graphql/errors.js';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type {
  StatementVectorPoint,
  StatementsVectorStore,
} from '../../integrations/vector-store.js';
import {
  statementDocumentSchema,
  statementSchema,
  type Statement,
  type StatementDocument,
  type UpdateStatementTextInput,
} from './validation.js';

export interface StatementInput {
  readonly id: string;
  readonly authorId: ObjectId | null;
  readonly text: string;
  readonly subtext: string | null;
  readonly sourceSegments: readonly string[];
  readonly order: number;
}

export interface ResearchStatementInput {
  readonly id: string;
  readonly researchId: string;
  readonly text: string;
  readonly order: number;
  readonly createdAt: Date;
}

const STATEMENTS_COLLECTION = 'statements';
const SOURCES_COLLECTION = 'sources';
const RESEARCHES_COLLECTION = 'researches';

export interface StatementsServiceDependencies {
  readonly db: Db;
  readonly embeddings?: EmbeddingsClient;
  readonly vectorStore?: StatementsVectorStore;
  readonly now?: () => Date;
}

export interface StatementsService {
  readonly listBySource: (sourceId: string, scope: AccessScope) => Promise<Statement[]>;
  readonly updateText: (input: UpdateStatementTextInput, scope: AccessScope) => Promise<Statement>;
  readonly replaceForSource: (
    sourceId: string,
    statements: readonly StatementInput[],
  ) => Promise<void>;
  readonly createInResearch: (input: ResearchStatementInput) => Promise<Statement>;
  readonly findByIds: (ids: readonly string[]) => Promise<Statement[]>;
  readonly findDocumentById: (id: string) => Promise<StatementDocument | null>;
}

export function toStatement(document: StatementDocument): Statement {
  return statementSchema.parse({
    id: document._id,
    sourceId: document.sourceId?.toHexString() ?? null,
    researchId: document.researchId?.toHexString() ?? null,
    authorId: document.authorId?.toHexString() ?? null,
    text: document.text,
    subtext: document.subtext,
    sourceSegments: document.sourceSegments,
    order: document.order,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
}

export function createStatementsService(
  dependencies: StatementsServiceDependencies,
): StatementsService {
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);
  const sources = dependencies.db.collection(SOURCES_COLLECTION);
  const researches = dependencies.db.collection(RESEARCHES_COLLECTION);

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  function toVectorPoint(document: StatementDocument, text: string): StatementVectorPoint {
    return {
      id: document._id,
      sourceId: document.sourceId?.toHexString() ?? null,
      researchId: document.researchId?.toHexString() ?? null,
      authorId: document.authorId?.toHexString() ?? null,
      text,
    };
  }

  async function restoreVector(
    vectorStore: StatementsVectorStore,
    point: StatementVectorPoint,
    vector: number[] | null,
  ): Promise<void> {
    if (vector === null) {
      return;
    }

    try {
      await vectorStore.upsert([point], [vector]);
    } catch {
      return;
    }
  }

  async function ensureSourceAccess(sourceId: string, scope: AccessScope): Promise<void> {
    const source = await sources.findOne(
      {
        _id: new ObjectId(sourceId),
        isArchived: false,
        ...(scope.isAdmin ? {} : { userId: scope.userId }),
      },
      { projection: { _id: 1 } },
    );

    if (source === null) {
      throw notFoundError('Source');
    }
  }

  async function ensureStatementAccess(
    document: StatementDocument,
    scope: AccessScope,
  ): Promise<void> {
    if (document.sourceId !== null) {
      await ensureSourceAccess(document.sourceId.toHexString(), scope);

      return;
    }

    if (document.researchId === null) {
      throw notFoundError('Statement');
    }

    const research = await researches.findOne(
      {
        _id: document.researchId,
        ...(scope.isAdmin ? {} : { userId: scope.userId }),
      },
      { projection: { _id: 1 } },
    );

    if (research === null) {
      throw notFoundError('Statement');
    }
  }

  return {
    async listBySource(sourceId: string, scope: AccessScope): Promise<Statement[]> {
      await ensureSourceAccess(sourceId, scope);

      const filter: Filter<StatementDocument> = { sourceId: new ObjectId(sourceId) };
      const documents = await statements.find(filter).sort({ order: 1, _id: 1 }).toArray();

      return documents.map(toStatement);
    },

    async updateText(input: UpdateStatementTextInput, scope: AccessScope): Promise<Statement> {
      const existing = await statements.findOne({ _id: input.id });

      if (existing === null) {
        throw notFoundError('Statement');
      }

      await ensureStatementAccess(existing, scope);

      const embeddings = dependencies.embeddings;
      const vectorStore = dependencies.vectorStore;

      if (embeddings === undefined || vectorStore === undefined) {
        throw new Error(
          'Обновление вектора тезиса недоступно: не настроены embeddings или vectorStore',
        );
      }

      const newVector = await embeddings.embed(input.text);
      const previousVector = await vectorStore.getVector(existing._id);

      await vectorStore.upsert([toVectorPoint(existing, input.text)], [newVector]);

      let document: StatementDocument | null;

      try {
        document = await statements.findOneAndUpdate(
          { _id: existing._id },
          { $set: { text: input.text, updatedAt: currentDate() } },
          { returnDocument: 'after' },
        );
      } catch (error) {
        await restoreVector(vectorStore, toVectorPoint(existing, existing.text), previousVector);
        throw error;
      }

      if (document === null) {
        await restoreVector(vectorStore, toVectorPoint(existing, existing.text), previousVector);
        throw notFoundError('Statement');
      }

      return toStatement(statementDocumentSchema.parse(document));
    },

    async replaceForSource(sourceId: string, inputs: readonly StatementInput[]): Promise<void> {
      const now = currentDate();
      const documents = inputs.map((input) =>
        statementDocumentSchema.parse({
          _id: input.id,
          sourceId: new ObjectId(sourceId),
          researchId: null,
          authorId: input.authorId,
          text: input.text,
          subtext: input.subtext,
          sourceSegments: [...input.sourceSegments],
          order: input.order,
          createdAt: now,
          updatedAt: now,
        }),
      );

      await statements.deleteMany({ sourceId: new ObjectId(sourceId) });

      if (documents.length > 0) {
        await statements.insertMany(documents);
      }
    },

    async createInResearch(input: ResearchStatementInput): Promise<Statement> {
      const document = statementDocumentSchema.parse({
        _id: input.id,
        sourceId: null,
        researchId: new ObjectId(input.researchId),
        authorId: null,
        text: input.text,
        subtext: null,
        sourceSegments: [],
        order: input.order,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      });

      await statements.insertOne(document);

      return toStatement(document);
    },

    async findByIds(ids: readonly string[]): Promise<Statement[]> {
      if (ids.length === 0) {
        return [];
      }

      const documents = await statements.find({ _id: { $in: [...ids] } }).toArray();
      const byId = new Map(documents.map((document) => [document._id, document]));

      return ids
        .map((id) => byId.get(id))
        .filter((document): document is StatementDocument => document !== undefined)
        .map(toStatement);
    },

    async findDocumentById(id: string): Promise<StatementDocument | null> {
      const document = await statements.findOne({ _id: id });

      if (document === null) {
        return null;
      }

      return statementDocumentSchema.parse(document);
    },
  };
}
